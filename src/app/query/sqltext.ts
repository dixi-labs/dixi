/* query/sqltext.ts — reads SQL while somebody is still writing it: the words of the text, which table an alias stands for, what may
 * come next at the caret, which bracket belongs to which, and where a message of the database points. The editor
 * (sql-editor.client.ts) draws with it; the server (models.js, sqlrun.js) checks with it, so both read a text the same way.
 *
 * Unlike lineage.js, which reads a finished SELECT or says that it cannot, nothing here gives up: half a statement is the normal case.
 * Everything is a pure function of the text and the type of the connection.
 * Browser: window.DixiSqlText. Node: require('./query/sqltext.js'). */
import type { Dict } from '../types/core.js';
/** A word of the text: see tokens(). */
/** What may be written at the caret (see complete). */
interface Completion { from: number; to: number; word: string; kind: string; path: string[]; tables: Source[]; names: string[]; given: string[] }
interface Token { k: string; v: string; a: number; b: number; open?: boolean; line?: boolean; esc?: boolean }
/** A table the SQL reads: its alias and name, or the columns an inner SELECT gives. */
interface Source { alias: string; n?: number; parts?: string[]; cols?: string[]; from?: Source[] }
/** A text cut into signs, and what is read out of it (below). */
interface Reading {
  sql: string; type: string; T: Token[]; M: number[]; parts: Dict | null; near?: number[];
  isSet(i: number): boolean; path(i: number): { parts: string[]; end: number }; named(): Dict; from(i: number, j: number, deep?: number): Source[];
  derived(i: number, j: number, deep?: number): Dict; around(pos: number): Source[]; given(pos: number): string[];
}

function set(s: string) { var o = Object.create(null); s.split(/\s+/).forEach(function (w) { o[w] = 1; }); return o; }
// ── dialects ──
var HASH = set('bigquery mysql clickhouse'), DQ_TEXT = set('bigquery mysql databricks'), BACKSLASH = set('bigquery mysql databricks snowflake clickhouse redshift'), NESTED = set('postgres sqlserver duckdb'), FLAT = set('databricks snowflake clickhouse redshift trino oracle');
var WORDS = 'SELECT DISTINCT FROM WHERE GROUP BY HAVING ORDER ASC DESC LIMIT OFFSET JOIN LEFT RIGHT FULL INNER OUTER CROSS ON USING AS AND OR NOT NULL IS IN EXISTS BETWEEN LIKE CASE WHEN THEN ELSE END '
  + 'UNION ALL INTERSECT EXCEPT WITH OVER PARTITION ROWS RANGE UNBOUNDED PRECEDING FOLLOWING CURRENT ROW CAST TRUE FALSE';
var MORE: Dict<string> = {
  postgres: 'ILIKE FILTER LATERAL INTERVAL FETCH FIRST NEXT ONLY NULLS LAST RECURSIVE MATERIALIZED WINDOW SIMILAR TO', mysql: 'INTERVAL DIV REGEXP RECURSIVE WINDOW SEPARATOR STRAIGHT_JOIN',
  sqlserver: 'TOP APPLY PIVOT UNPIVOT FETCH NEXT ONLY PERCENT TIES', snowflake: 'ILIKE QUALIFY LATERAL INTERVAL NULLS FIRST LAST PIVOT UNPIVOT RECURSIVE SAMPLE MINUS',
  databricks: 'ILIKE RLIKE QUALIFY LATERAL VIEW INTERVAL NULLS FIRST LAST PIVOT UNPIVOT SEMI ANTI TABLESAMPLE MINUS', bigquery: 'QUALIFY UNNEST INTERVAL NULLS FIRST LAST PIVOT UNPIVOT REPLACE STRUCT ARRAY RECURSIVE TABLESAMPLE WINDOW', dixi: 'GLOB COLLATE NULLS FIRST LAST RECURSIVE WINDOW FILTER',
  clickhouse: 'PREWHERE FINAL SAMPLE GLOBAL ANY ALL ASOF SEMI ANTI ARRAY SETTINGS FORMAT ILIKE QUALIFY INTERVAL NULLS FIRST LAST WINDOW TOTALS ROLLUP', redshift: 'ILIKE QUALIFY INTERVAL TOP NULLS FIRST LAST PIVOT UNPIVOT RECURSIVE SIMILAR TO MINUS',
  oracle: 'FETCH FIRST NEXT ONLY NULLS LAST CONNECT PRIOR START PIVOT UNPIVOT MINUS INTERVAL', trino: 'FETCH FIRST NEXT ONLY NULLS LAST INTERVAL UNNEST RECURSIVE WINDOW FILTER TABLESAMPLE ESCAPE',
  duckdb: 'ILIKE QUALIFY FILTER LATERAL INTERVAL NULLS FIRST LAST PIVOT UNPIVOT SEMI ANTI ASOF RECURSIVE WINDOW EXCLUDE SAMPLE'
};
var CALLS = 'COUNT SUM AVG MIN MAX COALESCE NULLIF ROUND ABS LOWER UPPER TRIM REPLACE ROW_NUMBER RANK DENSE_RANK LAG LEAD';
var MORE_CALLS: Dict<string> = {
  postgres: 'DATE_TRUNC EXTRACT TO_CHAR TO_DATE NOW CONCAT SUBSTRING LENGTH STRING_AGG FLOOR CEIL GREATEST LEAST', mysql: 'DATE_FORMAT DATE_ADD DATE_SUB YEAR MONTH DAY CONCAT SUBSTRING LENGTH GROUP_CONCAT IFNULL IF NOW CURDATE FLOOR CEIL GREATEST LEAST',
  sqlserver: 'DATEPART DATEADD DATEDIFF DATEFROMPARTS YEAR MONTH DAY CONVERT TRY_CAST ISNULL CONCAT SUBSTRING LEN STRING_AGG GETDATE FLOOR CEILING IIF', snowflake: 'DATE_TRUNC DATEADD DATEDIFF YEAR MONTH TO_CHAR TO_DATE TRY_CAST IFF NVL CONCAT SUBSTR LENGTH LISTAGG FLOOR CEIL GREATEST LEAST',
  databricks: 'DATE_TRUNC DATE_ADD DATE_FORMAT DATEDIFF YEAR MONTH TO_DATE TRY_CAST NVL CONCAT SUBSTRING LENGTH COLLECT_LIST FLOOR CEIL GREATEST LEAST IF', bigquery: 'DATE_TRUNC DATE_ADD DATE_SUB DATE_DIFF EXTRACT FORMAT_DATE PARSE_DATE SAFE_CAST SAFE_DIVIDE IFNULL IF COUNTIF CONCAT SUBSTR LENGTH STRING_AGG FLOOR CEIL GREATEST LEAST',
  dixi: 'STRFTIME DATE SUBSTR LENGTH IFNULL IIF GROUP_CONCAT PRINTF TOTAL',
  clickhouse: 'toDate toStartOfMonth toMonday toYear toMonth dateDiff addDays addMonths formatDateTime countIf sumIf uniqExact quantileExact argMax argMin if multiIf ifNull concat substring lengthUTF8 lowerUTF8 groupArray floor ceil greatest least',
  redshift: 'DATE_TRUNC DATEADD DATEDIFF EXTRACT TO_CHAR TO_DATE GETDATE NVL CONCAT SUBSTRING LEN LISTAGG FLOOR CEIL GREATEST LEAST', oracle: 'TRUNC ADD_MONTHS EXTRACT TO_CHAR TO_DATE TO_NUMBER NVL DECODE SUBSTR INSTR LENGTH LISTAGG SYSDATE LAST_DAY FLOOR CEIL GREATEST LEAST',
  trino: 'DATE_TRUNC DATE_ADD DATE_DIFF DATE_FORMAT DATE_PARSE YEAR MONTH DAY_OF_WEEK TRY_CAST TRY IF CONCAT SUBSTR LENGTH LISTAGG APPROX_PERCENTILE COUNT_IF FLOOR CEIL GREATEST LEAST',
  duckdb: 'DATE_TRUNC DATE_DIFF DATE_PART STRFTIME STRPTIME YEAR MONTH TRY_CAST IFNULL CONCAT SUBSTRING LENGTH STRING_AGG MEDIAN QUANTILE_CONT ARG_MAX ARG_MIN FLOOR CEIL GREATEST LEAST'
};
var kept: Dict = {};
function vocabulary(type: string) {
  if (!kept[type]) kept[type] = { words: (WORDS + ' ' + (MORE[type] || '')).trim().split(/\s+/), calls: (CALLS + ' ' + (MORE_CALLS[type] || '')).trim().split(/\s+/) };
  if (!kept[type].is) kept[type].is = set(kept[type].words.join(' '));
  return kept[type];
}
var KNOWN = set(WORDS + ' ' + Object.keys(MORE).map(function (k) { return MORE[k]; }).join(' '));

// ── names ──
var MARK: Dict<string[]> = { sqlserver: ['[', ']'], mysql: ['`', '`'], databricks: ['`', '`'], bigquery: ['`', '`'] };
// Read as something else without quotation marks although no suggestion offers them: «SELECT user» is who is signed in to Postgres.
var TAKEN = set('TABLE USER KEY KEYS INDEX VALUES COLUMN CHECK DEFAULT PRIMARY REFERENCES CREATE DROP INSERT UPDATE DELETE INTO SET TO TRIGGER GRANT DATABASE SCHEMA RANK GROUPS READ WRITE CURRENT_DATE CURRENT_USER SESSION_USER');
/** A name as it must stand in the text: quoted when the engine would read it as something else. */
function quoteName(type: string, name: any) {
  var s = String(name), plain = type === 'postgres' || type === 'redshift' ? /^[a-z_][a-z0-9_$]*$/ : type === 'oracle' ? /^[A-Z][A-Z0-9_$]*$/ : type === 'snowflake' ? /^[A-Z_][A-Z0-9_$]*$/ : /^[A-Za-z_][A-Za-z0-9_]*$/;
  if (plain.test(s) && !KNOWN[s.toUpperCase()] && !TAKEN[s.toUpperCase()]) return s;
  var m = MARK[type] || ['"', '"'];
  return m[0] + s.split(m[1]).join(m[1] + m[1]) + m[1];
}

// ── words ──
var SPACE = /\s+/y, BLANKS = /[ \t-\r]+/y, WORD = /[\p{L}_@#$][\p{L}\p{N}_@#$]*/uy, NUM = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
// Where the reading of an engine decides what is text and what is SQL, its own rule: to Postgres everything above ASCII is a letter, even a
// no-break space, and # is a sign; to MySQL and BigQuery # starts a comment, also right behind a name; Snowflake has $$ without a tag.
var LETTERS: Dict<RegExp> = { postgres: /[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*/y, snowflake: /\$\d+|[\p{L}_$][\p{L}\p{N}_$]*/uy, mysql: /[\p{L}_@$][\p{L}\p{N}_@$]*/uy }; LETTERS.bigquery = LETTERS.mysql; LETTERS.clickhouse = /[\p{L}_$][\p{L}\p{N}_$]*/uy;
var DOLLAR: Dict<RegExp> = { duckdb: /\$(?:[A-Za-z_]\w*)?\$/y, clickhouse: /\$(?:[A-Za-z_]\w*)?\$/y, postgres: /\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/y, snowflake: /\$\$/y };
function at(re: RegExp, s: string, i: number) { re.lastIndex = i; var m = re.exec(s); return m ? m[0] : ''; }
var last: { sql: string | null; type: string | null; T: Token[] } = { sql: null, type: null, T: null! };
/** → [{ k, v, a, b, open? }]: k = 'k' keyword · 'w' word · 'q' quoted name · 's' text · 'c' comment · 'n' number · 'p' {{placeholder}} · 'o' sign.
 *  v = the text (a name without its quotation marks); open = it is never closed and runs to the end. */
function tokens(sql: any, type: string): Token[] {
  sql = String(sql || '');
  if (last.sql === sql && last.type === type) return last.T;
  var T: any[] = [], n = sql.length, i = 0, a: any, c, d, s, e, open: any;
  function add(k: string, v?: string) { var t: Token = { k: k, v: v === undefined ? sql.slice(a, i) : v, a: a, b: i }; if (open) t.open = true; T.push(t); }
  function until(q: string, esc?: boolean, once?: boolean) {               // the end of a quoted run that starts at i; once = two quotation marks are an end and a new start, not a sign of the text
    for (var p = i + 1; p < n; p++) {
      if (esc && sql[p] === '\\') { p++; continue; }
      if (sql[p] === q) { if (!once && sql[p + 1] === q) { p++; continue; } return p + 1; }
    }
    open = true; return n;
  }
  function find(x: string, from: number) { var p = sql.indexOf(x, from); if (p < 0) { open = true; return n; } return p + x.length; }
  function blank(p: number) { var x = sql.charCodeAt(p); return p >= n || x <= 32 || x === 127; }
  while (i < n) {
    c = sql[i]; d = sql[i + 1]; a = i; open = false;
    if ((s = at(type === 'postgres' ? BLANKS : SPACE, sql, i))) { i += s.length; continue; }
    // MySQL reads «--» as a comment only when a space follows: 1--1 is a sum there.
    if ((c === '-' && d === '-' && (type !== 'mysql' || blank(i + 2))) || (c === '#' && HASH[type]) || (c === '/' && d === '/' && type === 'snowflake')) {
      do { e = sql.indexOf('\n', i); i = e < 0 ? n : e + 1; } while (e > 0 && type === 'databricks' && sql[e - 1] === '\\');      // there a \ at the end of the line carries the comment on
      if (e >= 0) i = e; add('c'); T[T.length - 1].line = true; continue; }
    if (c === '/' && d === '*') {
      if (!NESTED[type]) i = find('*/', i + 2);
      else { var deep = 1; i += 2; while (i < n && deep) { if (sql[i] === '*' && sql[i + 1] === '/') { deep--; i += 2; } else if (sql[i] === '/' && sql[i + 1] === '*') { deep++; i += 2; } else i++; } if (deep) { open = true; i = n; } }
      add('c'); continue;
    }
    if (c === '{' && d === '{') { e = sql.indexOf('}}', i); if (e > 0) { i = e + 2; add('p'); continue; } }
    if (type === 'bigquery' && (sql.startsWith("'''", i) || sql.startsWith('"""', i))) {
      e = i + 3; while (e < n && !sql.startsWith(c + c + c, e)) e += sql[e] === '\\' ? 2 : 1;                  // in r'''…''' too, a \ keeps the sign behind it in the text
      open = e >= n; i = Math.min(n, e + 3); add('s'); continue;
    }
    if (c === "'" || (c === '"' && DQ_TEXT[type])) {
      var before = T[T.length - 1], prefix = before && before.b === i && /^[wk]$/.test(before.k) ? before.v.toUpperCase() : '';
      // Oracle: q'[it's]' is one text, whatever sign it chose; nothing in it ends it but that sign and a quotation mark.
      if (type === 'oracle' && c === "'" && (prefix === 'Q' || prefix === 'NQ') && i + 1 < n) {
        var close = ({ '[': ']', '(': ')', '{': '}', '<': '>' } as Dict<string>)[sql[i + 1]] || sql[i + 1];
        i = find(close + "'", i + 2); add('s'); continue;
      }
      // Postgres joins texts that follow each other on new lines and reads the later ones like the first: E'a' ⏎ '\''.
      for (e = T.length - 1; e >= 0 && T[e].k === 'c';) e--;
      var raw = type === 'databricks' && prefix === 'R', esc = type === 'postgres' ? prefix === 'E' || (e >= 0 && !!T[e].esc) : type === 'duckdb' ? prefix === 'E' : !!BACKSLASH[type] && !raw;
      i = until(c, esc, raw || type === 'bigquery'); add('s'); if (esc && type === 'postgres') T[T.length - 1].esc = true; continue;
    }
    if (c === '$' && DOLLAR[type] && (s = at(DOLLAR[type], sql, i))) { i = find(s, i + s.length); add('s'); continue; }
    if (c === '"' || c === '`') { i = until(c, type === 'bigquery', type === 'bigquery'); add('q', sql.slice(a + 1, open ? n : i - 1).split(c + c).join(c)); continue; }
    if (c === '[' && (type === 'sqlserver' || type === 'dixi')) { i = until(']', false); add('q', sql.slice(a + 1, open ? n : i - 1).split(']]').join(']')); continue; }
    if (!(c === '.' && T.length && /[wqk]/.test(T[T.length - 1].k) && T[T.length - 1].b === i) && (s = at(NUM, sql, i))) { i += s.length; add('n'); continue; }
    if ((s = at(LETTERS[type] || WORD, sql, i))) { i += s.length; var p = T[T.length - 1]; add(vocabulary(type).is[s.toUpperCase()] && !(p && p.v === '.' && p.k === 'o') ? 'k' : 'w'); continue; }
    i++; add('o');
  }
  last = { sql: sql, type: type, T: T };
  return T;
}
function is(t: Token | null | undefined, w: string) { return !!t && t.k !== 'q' && t.k !== 's' && t.k !== 'c' && w.indexOf(' ' + t.v.toUpperCase() + ' ') >= 0; }
function sign(t: Token | null | undefined, v: string) { return !!t && t.k === 'o' && t.v === v; }
function isName(t: Token | null | undefined) { return !!t && (t.k === 'w' || t.k === 'q'); }
/** The name the engine keeps: «AS Total» is total in Postgres and TOTAL in Snowflake, so "Total" would not find it. */
function stored(t: any, type: string) { return t.k === 'q' ? t.v : type === 'postgres' || type === 'redshift' || type === 'trino' ? t.v.toLowerCase() : type === 'snowflake' || type === 'oracle' ? t.v.toUpperCase() : t.v; }

// ── brackets ──
var PAIR: Dict<string> = { ')': '(', ']': '[', '}': '{' };
/** Index of the partner of every bracket; −1 = it has none. */
function pairs(T: Token[]) {
  var M: any[] = [], st: any[] = [];
  T.forEach(function (t, i) {
    if (t.k !== 'o') return;
    if (t.v === '(' || t.v === '[' || t.v === '{') { st.push(i); M[i] = -1; }
    else if (PAIR[t.v]) { var o = st.length && T[st[st.length - 1]].v === PAIR[t.v] ? st.pop() : -1; M[i] = o; if (o >= 0) M[o] = i; }
  });
  return M;
}
/** The bracket next to the caret and its partner: { a, b } (offsets), b = −1 when it has none; null when there is no bracket. */
function bracketAt(sql: string, type: string, pos: number) {
  var T = tokens(sql, type), M: number[] | null = null;
  for (var i = 0; i < T.length && T[i].a <= pos; i++) {
    if (T[i].k !== 'o' || !/[()[\]{}]/.test(T[i].v) || (T[i].a !== pos && T[i].b !== pos)) continue;
    if (T[i].b === pos && T[i + 1] && T[i + 1].a === pos && /^[([{]$/.test(T[i + 1].v) && !/^[([{]$/.test(T[i].v)) i++;      // «)(»: the one after the caret
    M = pairs(T); return { a: T[i].a, b: M[i] < 0 ? -1 : T[M[i]].a };
  }
  return null;
}

// ── one statement, read only ──
/** The statement without the comments and the semicolon behind it: a comment at the end would swallow what is put after it. */
function body(sql: any, type: string) {
  sql = String(sql || ''); var T = tokens(sql, type), i = T.length - 1;
  while (i >= 0 && ((T[i].k === 'c' && !T[i].open) || sign(T[i], ';'))) i--;
  return i < 0 ? '' : sql.slice(0, T[i].b).trim();
}
// Read-only is not harmless: these read files of the server, reach other systems, run a SELECT given as text, or hold up the database, and a
// read-only transaction does not stop them. A list of names is a help, not a wall: what counts is what the account of the connection may do.
var REFUSED: Dict<RegExp> = {
  postgres: /^(pg_(read_file|read_binary_file|ls_\w+|stat_file|sleep\w*|(terminate|cancel)_backend|reload_conf|rotate_logfile)|dblink\w*|lo_(import|export)|set_config|(query|cursor|table|schema|database)_to_xml\w*)$/i,
  mysql: /^(load_file|sleep|benchmark|get_lock|sys_(exec|eval))$/i, sqlserver: /^(openrowset|openquery|opendatasource|xp_\w+|fn_(get_audit_file|trace_gettable|xe_file_target_read_file))$/i,
  dixi: /^(load_extension|readfile|writefile|fsdir)$/i,
  clickhouse: /^(file\w*|url\w*|s3\w*|gcs|azureBlobStorage\w*|hdfs\w*|remote\w*|cluster\w*|mysql|postgresql|mongodb|redis|sqlite|odbc|jdbc|executable\w*|python|deltaLake\w*|iceberg\w*|hudi\w*|paimon\w*|input|merge\w*|dictionary|sleep\w*|catboostEvaluate|reloadConfig\w*|addressTo\w+)$/i,
  redshift: /^(pg_(read_file|ls_\w+|sleep\w*|(terminate|cancel)_backend)|set_config|lo_(import|export)|dblink\w*)$/i,
  oracle: /^(httpuritype|bfilename|ftpuritype|dburitype|sys_exec|request|get_response|run_job)$/i, trino: /^(query|raw_query|procedure)$/i,
  duckdb: /^(read_\w+|parquet_\w+|glob|sniff_csv|getenv|query|query_table|sqlite_\w+|postgres_\w+|mysql_\w+|iceberg_\w+|delta_\w+|\w+_scan|duckdb_secrets)$/i
};
/** A comment two readers end in two places: an inner one, a lone carriage return, a quotation mark in a hint (that is no comment to the engine). */
function unclear(t: Token, type: string) {
  if (t.line) return /\r(?!$)/.test(t.v);
  return (!!FLAT[type] && t.v.indexOf('/*', 2) > 0) || ((type === 'databricks' || type === 'mysql') && /^\/\*\+[\s\S]*['"`]/.test(t.v));
}
/** What must never run, read the way the engine reads it (a \' ends no text in MySQL): { message, at } or null. words = the forbidden ones. */
function guard(sql: string, type: string, words?: RegExp | null) {
  var T = tokens(sql, type), M = pairs(T), done = false;
  for (var i = 0; i < T.length; i++) {
    var t = T[i];
    if (t.k === 'c') { if (type === 'mysql' && /^\/\*M?!/.test(t.v)) return { message: 'Comments that MySQL runs (/*! … */) are not allowed.', at: t.a }; if (unclear(t, type)) return { message: 'Databases read this comment in different ways. Write it without quotation marks and without another comment inside.', at: t.a }; continue; }
    if (done) return { message: 'Only one SQL statement is allowed.', at: t.a };
    if (sign(t, ';')) done = true;
    if (sign(t, ')') && M[i] < 0) return { message: 'This closing bracket has no opening bracket.', at: t.a };
    if ((t.k === 'w' || t.k === 'k') && words && words.test(t.v)) return { message: '"' + t.v.toUpperCase() + '" is not allowed. Models are read-only.', at: t.a };
    if (type === 'oracle' && (t.k === 'w' || t.k === 'k') && /^(function|procedure|pragma)$/i.test(t.v)) return { message: '"' + t.v.toUpperCase() + '" is not allowed: only a plain SELECT can be used.', at: t.a };
    // The packages of Oracle that reach files, other machines or the jobs of the database: utl_http.request(…), dbms_scheduler…
    if (type === 'oracle' && /[wq]/.test(t.k) && /^(utl_|dbms_(?!lob$|random$))/i.test(t.v)) return { message: 'The package "' + t.v + '" is not allowed: it can reach files or other systems.', at: t.a };
    if (REFUSED[type] && /[wkq]/.test(t.k)) {
      var o = i + 1; while (T[o] && T[o].k === 'c') o++;
      // U&"…" can spell any name with numbers, so it is not looked up.
      if (sign(T[o], '(') && (REFUSED[type].test(t.v) || (t.k === 'q' && sign(T[i - 1], '&') && T[i - 1].b === t.a && is(T[i - 2], ' U ')))) return { message: 'The function "' + t.v + '" is not allowed: it can reach files or other systems, or hold up the database.', at: t.a };
    }
  }
  return null;
}
/** One plain SELECT / WITH without a word of `words`, read the way the engine reads it: { message, at } or null. Without the lists of functions above:
 *  this also runs before every refresh, on SQL an admin wrote (datasources/dixi-connect.mts). */
function onlyReads(sql: string, type: string, words: RegExp) {
  var T = tokens(sql, type), done = false, first = true;
  for (var i = 0; i < T.length; i++) {
    var t = T[i];
    if (t.open) return { message: 'A quotation mark or a comment is not closed.', at: t.a };
    if (t.k === 'c') continue;
    if (done) return { message: 'Use one SQL statement per query.', at: t.a };
    if (sign(t, ';')) { done = true; continue; }
    if (first && !is(t, ' SELECT WITH ')) return { message: 'only SELECT / WITH queries are allowed.', at: t.a };
    first = false;
    if ((t.k === 'w' || t.k === 'k') && words.test(t.v)) return { message: '"' + t.v.toUpperCase() + '" is not allowed. Only read queries are supported.', at: t.a };
  }
  return first ? { message: 'SQL is empty.', at: 0 } : null;
}
/** What is not finished: an open text, comment or bracket. { message, at } or null. */
function unfinished(sql: string, type: string) {
  var T = tokens(sql, type), M = pairs(T);
  for (var i = 0; i < T.length; i++) {
    if (T[i].open) return { message: T[i].k === 'c' ? 'This comment is not closed.' : 'This quotation mark is not closed.', at: T[i].a };
    if (T[i].k === 'o' && T[i].v === '(' && M[i] < 0) return { message: 'This bracket is not closed.', at: T[i].a };
  }
  return null;
}
/** Does the outermost SELECT have this clause? */
function hasClause(sql: string, type: string, word: string) {
  var T = tokens(sql, type), M = pairs(T);
  for (var i = 0; i < T.length; i++) { if (M[i] > i) i = M[i]; else if (is(T[i], ' ' + word + ' ')) return true; }
  return false;
}

// ── tables and aliases ──
var SETS = ' UNION INTERSECT EXCEPT MINUS ', AFTER_FROM = ' WHERE GROUP HAVING ORDER LIMIT OFFSET FETCH QUALIFY WINDOW SELECT ';
function Reader(this: Reading, sql: string, type: string) {
  this.sql = sql; this.type = type;
  this.T = tokens(sql, type).filter(function (t) { return t.k !== 'c'; });
  this.M = pairs(this.T); this.parts = null;
}
Reader.prototype = {
  isSet: function (i: number) { return is(this.T[i], SETS) && !(is(this.T[i], ' EXCEPT ') && sign(this.T[i - 1], '*')); },
  /** a.b.c at i → { parts, end } */
  path: function (i: number) {
    var T = this.T, parts: any[] = [], p = i;
    while (isName(T[p]) || (p > i && T[p] && T[p].k === 'k')) {
      var v = T[p].v, dash = this.type === 'bigquery' && T[p].k === 'w'; p++;
      while (dash && sign(T[p], '-') && T[p].a === T[p - 1].b && T[p + 1] && T[p + 1].a === T[p].b) { v += '-' + T[p + 1].v; p += 2; }       // my-project.sales.orders
      if (this.type === 'bigquery' && T[p - 1].k === 'q') parts = parts.concat(v.split('.')); else parts.push(v);
      if (!sign(T[p], '.')) break;
      p++;
    }
    return { parts: parts, end: p };
  },
  /** The WITH parts of the whole text: name → [first, last) token of its SELECT. */
  named: function () {
    if (this.parts) return this.parts;
    var T = this.T, o = this.parts = Object.create(null);
    for (var i = 1; i < T.length; i++) {
      if (!isName(T[i]) || !(is(T[i - 1], ' WITH RECURSIVE ') || (sign(T[i - 1], ',') && !sign(T[i + 1], '.')))) continue;
      var p = i + 1; if (sign(T[p], '(') && this.M[p] > 0) p = this.M[p] + 1;
      if (!is(T[p], ' AS ')) continue;
      p++; while (is(T[p], ' NOT MATERIALIZED ')) p++;
      if (sign(T[p], '(') && is(T[p + 1], ' SELECT WITH ')) o[T[i].v.toLowerCase()] = [p + 1, this.M[p] < 0 ? T.length : this.M[p], stored(T[i], this.type)];
    }
    return o;
  },
  /** The FROM of the tokens [i, j), outside inner brackets → [{ alias, parts } | { alias, cols, from }] */
  from: function (i: number, j: number, deep?: number) {
    var T = this.T, M = this.M, out: Source[] = [], on = false;
    while (i < j) {
      var t = T[i], open = false;
      if ((is(t, ' FROM ') && !is(T[i - 1], ' DISTINCT ')) || is(t, ' JOIN STRAIGHT_JOIN APPLY ')) { on = open = true; }
      else if (on && sign(t, ',')) open = true;
      else if (is(t, AFTER_FROM)) on = false;
      if (!open) { i = M[i] > i ? M[i] + 1 : i + 1; continue; }
      i++; while (is(T[i], ' LATERAL ONLY ')) i++;
      var x: any = null, n = i;
      if (sign(T[i], '(')) { var e = M[i] < 0 ? j : M[i]; x = this.derived(i + 1, e, deep); i = Math.min(e + 1, j); }
      else if (isName(T[i])) {
        var p = this.path(i); i = p.end;
        if (sign(T[i], '(')) { i = M[i] < 0 ? j : M[i] + 1; continue; }              // a function that returns rows
        var w = p.parts.length === 1 && this.named()[p.parts[0].toLowerCase()];
        x = w ? this.derived(w[0], w[1], deep) : { parts: p.parts }; x.alias = stored({ k: T[p.end - 1].k, v: p.parts[p.parts.length - 1] }, this.type);
      } else continue;
      if (is(T[i], ' AS ')) i++;
      if (i < j && isName(T[i])) { x.alias = stored(T[i], this.type); i++; }
      if (x.alias) { x.n = n; out.push(x); }
    }
    return out;
  },
  /** What an inner SELECT gives: its own column names, and the tables behind a «*». */
  derived: function (i: number, j: number, deep?: number) {
    var T = this.T, M = this.M, type = this.type, out: Required<Pick<Source, 'cols' | 'from'>> = { cols: [], from: [] };
    deep = (deep || 0) + 1; if (deep > 6) return out;
    if (sign(T[i], '(')) return this.derived(i + 1, M[i] < 0 ? j : M[i], deep);
    while (i < j && !is(T[i], ' SELECT ')) i = M[i] > i ? M[i] + 1 : i + 1;             // past the WITH parts
    if (i >= j) return out;
    var end = i + 1; while (end < j && !this.isSet(end) && !sign(T[end], ')')) end = M[end] > end ? M[end] + 1 : end + 1;
    var stop = i + 1; while (stop < end && !is(T[stop], ' FROM ')) stop = M[stop] > stop ? M[stop] + 1 : stop + 1;
    var tables = this.from(stop, end, deep), a = i + 1;
    function item(b: number) {
      var l = T[b - 1];
      for (var p = a; p < b; p = M[p] > p ? M[p] + 1 : p + 1) if (sign(T[p], '*') && (p === a || sign(T[p - 1], '.') || is(T[p - 1], ' DISTINCT ALL '))) {
        var who = sign(T[p - 1], '.') && T[p - 2] ? T[p - 2].v.toLowerCase() : '';
        out.from = out.from.concat(tables.filter(function (x) { return !who || x.alias.toLowerCase() === who; })); return;
      }
      if (b > a && (isName(l) || (l.k === 'k' && is(T[b - 2], ' AS ')))) out.cols.push(stored(l, type));
    }
    for (var p = a; p < stop; p = M[p] > p ? M[p] + 1 : p + 1) if (sign(T[p], ',')) { item(p); a = p + 1; }
    item(stop);
    return out;
  },
  /** The tables a name at this place may come from, the nearest SELECT first. */
  around: function (pos: number) {
    var T = this.T, M = this.M, st: number[] = [], n = 0, out: Source[] = [];
    while (n < T.length && T[n].a < pos) { if (sign(T[n], '(')) st.push(n); else if (sign(T[n], ')')) st.pop(); n++; }
    for (;;) {
      var o = st.length ? st.pop()! : -1, i = o + 1, j = o < 0 || M[o] < 0 ? T.length : M[o], a = i, b = j;
      for (var p = i; p < j; p = M[p] > p ? M[p] + 1 : p + 1) if (this.isSet(p) || sign(T[p], ';')) { if (T[p].a < pos) a = p + 1; else { b = p; break; } }
      if (!this.near) this.near = [a, b];
      // A bracket that is not closed yet runs to the end, and so does what is around it: each table once.
      out = out.concat(this.from(a, b, 0).filter(function (x) { return !out.some(function (y) { return y.n === x.n; }); }));
      // A WITH part and a table in brackets do not see the tables outside; a SELECT inside WHERE does.
      if (o < 0 || (is(T[i], ' SELECT WITH ') && (is(T[o - 1], ' AS FROM JOIN MATERIALIZED ') || sign(T[o - 1], ',')))) return out;
    }
  },
  /** The names the SELECT around the caret gives its own columns, where the engine knows them: ORDER BY, and mostly GROUP BY and HAVING. After around(). */
  given: function (pos: number) {
    var T = this.T, M = this.M, type = this.type, i = this.near![0], j = this.near![1], out: any[] = [], where = '', p, a, stop = -1;
    while (i < j && !is(T[i], ' SELECT ')) i = M[i] > i ? M[i] + 1 : i + 1;
    for (p = i; p < j && T[p].a < pos; p = M[p] > p ? M[p] + 1 : p + 1) { if (is(T[p], ' FROM ') && stop < 0) stop = p; if (is(T[p], AFTER_FROM + 'FROM ')) where = T[p].v.toUpperCase(); }
    if (stop < 0 || !(where === 'ORDER' || (type !== 'sqlserver' && (where === 'GROUP' || (type !== 'postgres' && /^(HAVING|QUALIFY)$/.test(where)))))) return out;
    for (a = p = i + 1; p <= stop; p = M[p] > p ? M[p] + 1 : p + 1) if (p === stop || sign(T[p], ',')) {
      var l = T[p - 1], b = T[p - 2];                     // «x + y» and «s.day» end with a name too, but give none
      if (p - a > 1 && ((is(b, ' AS ') && /[wkq]/.test(l.k)) || (isName(l) && (isName(b) || /[ns]/.test(b.k) || sign(b, ')') || sign(b, ']') || is(b, ' END NULL TRUE FALSE '))))) out.push(stored(l, type));
      a = p + 1;
    }
    return out;
  }
} as Omit<Reading, 'sql' | 'type' | 'T' | 'M' | 'parts'> & ThisType<Reading>;
/** Tables and aliases a column at pos may come from: [{ alias, parts }] for a table, [{ alias, cols, from }] for a WITH part or a SELECT in brackets. */
function tablesAt(sql: string, pos: number, type: string) { return new (Reader as any)(sql, type).around(pos); }

/** What may be written at the caret → null (inside a text, comment, number or a new name) or
 *  { from, to: the piece that is replaced · word: typed so far · kind: 'table' | 'column' | 'keyword' · path: names before the dot
 *    · tables: see tablesAt · names: WITH parts · given: names of the SELECT list } */
function complete(sql: string, pos: number, type: string) {
  var all = tokens(sql, type), cur: Token | null = null, t, i;
  for (i = 0; i < all.length && all[i].a < pos; i++) if (pos <= all[i].b) cur = all[i];
  if (cur && ((cur.k === 'c' && (pos < cur.b || cur.open || cur.line)) || (cur.k === 's' && (pos < cur.b || cur.open)) || cur.k === 'n' || cur.k === 'p')) return null;
  if (cur && cur.k === 'q' && pos === cur.b && !cur.open) return null;
  var R: Reading = new (Reader as any)(sql, type), T = R.T, name = cur && /[wkq]/.test(cur.k) ? cur : null, from = name ? name.a : pos;
  var out = { from: from, to: name && !name.open ? name.b : pos, word: name ? sql.slice(name.a + (name.k === 'q' ? 1 : 0), pos) : '', kind: 'column', path: [], tables: [], names: [], given: [] } as Completion;
  var p = -1; while (p + 1 < T.length && T[p + 1].b <= from) p++;
  if (sign(T[p], '.') && T[p].b === from) {
    var parts: any[] = [];
    while (sign(T[p], '.') && T[p - 1] && /[wkq]/.test(T[p - 1].k)) { parts = (type === 'bigquery' && T[p - 1].k === 'q' ? T[p - 1].v.split('.') : [T[p - 1].v]).concat(parts); p -= 2; }
    if (!parts.length) return null;
    out.path = parts;
  }
  t = T[p];
  if (is(t, ' FROM JOIN STRAIGHT_JOIN ') && !is(T[p - 1], ' DISTINCT ')) out.kind = 'table';
  else if (sign(t, ',')) {
    var b = p - 1, deep = 0;
    for (; b >= 0; b--) {
      if (sign(T[b], ')')) deep++; else if (sign(T[b], '(')) { if (!deep) break; deep--; }
      else if (!deep && is(T[b], ' FROM JOIN ')) { out.kind = 'table'; break; } else if (!deep && is(T[b], AFTER_FROM + 'BY ')) break;
    }
  } else if (is(t, ' AS ')) { if (!out.path.length) return null; }
  else if (!out.path.length && (!t || isName(t) || /[nsp]/.test(t.k) || sign(t, ')') || sign(t, ';') || is(t, ' END NULL TRUE FALSE '))) out.kind = 'keyword';
  out.tables = R.around(from);
  if (out.kind === 'column' && !out.path.length) out.given = R.given(from);
  var withs = R.named(); out.names = Object.keys(withs).map(function (k) { return withs[k][2]; });
  return out;
}

/** The schema and table a written name means, among the schemas the source listed. null = it cannot be told. */
function locate(parts: string[], schemas: string[], type?: string) {
  var n = parts.length, table = parts[n - 1], low = function (s: any) { return String(s).toLowerCase(); };
  var pick = function (f: (s: string) => boolean) { var hit = schemas.filter(f); return hit.length === 1 ? { schema: hit[0], table: table } : null; };
  if (n === 1) return schemas.length === 1 ? { schema: schemas[0], table: table } : pick(function (s) { return /^(main|public|dbo)$/i.test(s); });
  var full = low(parts.slice(0, n - 1).join('.')), one = low(parts[n - 2]);
  return pick(function (s) { return low(s) === full; }) || pick(function (s) { return low(s) === one; }) || (n === 2 ? pick(function (s) { return low(s).split('.').pop() === one; }) : null);
}
/** The entries that fit the word, best first: beginning, beginning of a part (net_sales ← sal), anywhere. */
function rank(items: any[], word: string, max?: number) {
  var w = String(word || '').toLowerCase(), seen = Object.create(null);
  return items.map(function (x, i) {
    var s = String(x.name).toLowerCase(), p = s.indexOf(w), part = p > 0 && new RegExp('[^a-z0-9]').test(s[p - 1]);
    return { x: x, i: i, r: !w ? 0 : p < 0 ? 9 : s === w ? 0 : p === 0 ? 1 : part ? 2 : 3 };
  }).filter(function (o) { var k = o.x.kind + '\n' + o.x.name + '\n' + (o.x.put || ''); if (o.r > 8 || (o.r === 3 && o.x.kind === 'keyword') || seen[k]) return false; seen[k] = 1; return true; })
    .sort(function (a, b) { return a.r - b.r || a.i - b.i; }).slice(0, max || 50).map(function (o) { return o.x; });
}

// ── editing ──
function lineStart(s: string, p: number) { return s.lastIndexOf('\n', p - 1) + 1; }
/** The lines the selection touches; a selection that ends at the start of a line does not include that line. */
function block(s: string, a: number, b: number) { var e = b > a && s[b - 1] === '\n' ? b - 1 : b, end = s.indexOf('\n', e); return [lineStart(s, a), end < 0 ? s.length : end]; }
/** Change every line of a block with f; → { from, to, text, a, b }: what to replace and the selection afterwards. */
function eachLine(s: string, a: number, b: number, f: (l: string) => any) {
  var r = block(s, a, b), lines = s.slice(r[0], r[1]).split('\n'), at0 = r[0], na = a, nb = b;
  var text = lines.map(function (l) {
    var x = f(l), start = at0; at0 += l.length + 1;           // x = [position in the line, letters removed, letters put in]
    if (!x) return l;
    var p = start + x[0], d = x[2].length - x[1], move = function (c: number) { return c < p || (c === p && a !== b && c === a) ? 0 : Math.max(d, p - c); };
    na += move(a); nb += move(b);
    return l.slice(0, x[0]) + x[2] + l.slice(x[0] + x[1]);
  }).join('\n');
  return { from: r[0], to: r[1], text: text, a: na, b: nb };
}
function indent(s: string, a: number, b: number, out?: boolean) {
  return eachLine(s, a, b, function (l) { if (!out) return l ? [0, 0, '  '] : null; var m = /^(\t| {1,2})/.exec(l); return m ? [0, m[0].length, ''] : null; });
}
/** «-- » in front of the lines, or away when all of them have it. */
function comment(s: string, a: number, b: number) {
  var r = block(s, a, b), lines = s.slice(r[0], r[1]).split('\n').filter(function (l) { return l.trim(); });
  var off = lines.length > 0 && lines.every(function (l) { return /^\s*--/.test(l); }), left = Math.min.apply(null, lines.map(function (l) { return /^\s*/.exec(l)![0].length; }).concat(lines.length ? [] : [0]));
  return eachLine(s, a, b, function (l) { if (!l.trim() && lines.length) return null; var m = /^(\s*)(-- ?)/.exec(l); return off ? [m![1].length, m![2].length, ''] : [left, 0, '-- ']; });
}

// ── where the database points ──
function offsetOf(sql: string, line: number, col: number) {
  var p = 0; for (var i = 1; i < line; i++) { p = sql.indexOf('\n', p) + 1; if (!p) return -1; }
  var e = sql.indexOf('\n', p); return Math.min(p + Math.max(0, col), e < 0 ? sql.length : e);
}
/** The place in the text a message is about. err = { error, position?, line? } as dixi-query.mjs gives it; the statement ran as
 *  before + sql + …, on the same line, so only the first line is moved. → { message, at? } */
function errorAt(err: any, sql: string, before: string, type: string) {
  var m, text = String(err.error || 'No response from the source.').replace(/\s*== SQL ==[\s\S]*$/, ''), p = -1, col = null, line = 0, said = text;
  if (err.position && sql.indexOf('{{') < 0) p = Array.from(before + sql).slice(0, err.position - 1).join('').length - before.length;          // it counts letters, not UTF-16 units
  else if ((m = /\s*(?:at )?\[(\d+):(\d+)\]/.exec(text))) { line = +m[1]; col = (m[2] as any) - 1; said = text.replace(m[0], ''); }
  else if ((m = /\s*\(line (\d+), pos (\d+)\)/.exec(text))) { line = +m[1]; col = +m[2]; said = text.replace(m[0], ''); }
  else if ((m = /(?:error )?line (\d+) at position (\d+):?\s*/i.exec(text))) { line = +m[1]; col = +m[2]; said = text.replace(m[0], ''); }
  else if ((m = /\s*at line (\d+)\s*$/.exec(text))) { line = +m[1]; said = text.replace(m[0], ''); } else if (err.line) line = +err.line;
  else if (type === 'dixi' && (m = /near "([^"]+)"|(?:no such (?:column|table|function)|ambiguous column name): (\S+)/.exec(text))) {
    // SQLite names the word but not the place: it is told only when the word stands there once.
    var w = String(m[1] || m[2]).toLowerCase().split('.').pop(), hits = tokens(sql, type).filter(function (t) { return t.k !== 'c' && t.k !== 's' && t.v.toLowerCase() === w; });
    if (hits.length === 1) p = hits[0].a;
  }
  if (line && (sql.split('\n')[line - 1] || '').indexOf('{{') >= 0) { p = offsetOf(sql, line, 0); line = 0; }      // a date stood there when it ran: the column is another one
  if (line) p = line === 1 ? (col === null ? 0 : col - before.length) : offsetOf(sql, line, col || 0);
  return p >= 0 && p <= sql.length ? { message: said.trim() || text, at: p } : { message: text };
}

export = { tokens, vocabulary, quoteName, bracketAt, body, guard, onlyReads, unfinished, hasClause, tablesAt, complete,
  locate, rank, indent, comment, errorAt };
