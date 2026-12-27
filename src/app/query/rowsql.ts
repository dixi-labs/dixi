// query/rowsql.ts — a formula (query/engine.js) written as SQL, for every kind of source.
//
// The tree comes from the parser, never from a request, so a name is always a field of the model and a text or a date is
// always an escaped constant. The rules below exist so that one formula gives one number everywhere:
//   • whole numbers divide with decimals, and a division by zero is empty;
//   • a date is compared and counted by its day, whatever time it carries; HOUR is the only one that reads the time;
//   • WEEKDAY is 1 = Monday … 7 = Sunday; TODAY() is the day of the installation's clock, written in as a constant;
//   • TRUE / FALSE as the result of a field read «Yes» / «No»: some sources have no such type.
// Text compares the way the source does (MySQL and SQL Server usually ignore upper and lower case).

import type { Dict } from '../types/core.js';
/**
 * o = { t (kind of source), double (its floating point type, when whole numbers need it to divide), qStr, bucket, aggSql, col(name) → SQL of a field, today: 'YYYY-MM-DD' | '{{run_date}}' }
 * → { value(ast), field(ast) (a row-level field, booleans as Yes / No), part(level, column SQL) }
 */
function writer(o: Dict) {
  const t = o.t, lite = t === 'dixi', str = (v: string) => o.qStr(t, v);
  const day = (v: any) => (lite ? str(v) : t === 'oracle' ? `DATE '${String(v).replace(/'/g, '')}'` : t === 'clickhouse' ? `toDate32(${str(v)})` : `CAST(${str(v)} AS DATE)`);
  const typeOf = (n: any) => (require('./engine.js') as typeof import('./engine.js')).info(n).type;
  /** The sources that keep TRUE / FALSE as 1 / 0. */
  const bit = t === 'sqlserver' || t === 'mysql' || t === 'oracle' || lite;

  /** A condition: something that can stand after WHEN. */
  function cond(n: Dict): any {
    switch (n.t) {
      case 'calc': return cond(n.ast);
      case 'and': return `(${cond(n.a)} AND ${cond(n.b)})`;
      case 'or': return `(${cond(n.a)} OR ${cond(n.b)})`;
      case 'not': return `(NOT ${cond(n.a)})`;
      case 'cmp': return `(${value(n.a)} ${n.op} ${value(n.b)})`;
      case 'in': return `(${value(n.a)} IN (${n.list.map(value).join(', ')}))`;
      case 'col': return bit ? `(${o.col(n.col)} = 1)` : `(${o.col(n.col)} = TRUE)`;
      case 'call': {
        const [a, b] = n.args;
        if (n.fn === 'ISNULL') return `(${value(a)} IS NULL)`;
        if (n.fn === 'STARTSWITH') return `(${left(value(a), Array.from(b.v).length)} = ${str(b.v)})`;
        if (n.fn === 'CONTAINS') {
          const x = value(a), s = str(b.v);
          return ({ postgres: `(STRPOS(${x}, ${s}) > 0)`, bigquery: `(STRPOS(${x}, ${s}) > 0)`, mysql: `(LOCATE(${s}, ${x}) > 0)`, sqlserver: `(CHARINDEX(${s}, ${x}) > 0)`,
            snowflake: `(CHARINDEX(${s}, ${x}) > 0)`, databricks: `(INSTR(${x}, ${s}) > 0)`, dixi: `(INSTR(${x}, ${s}) > 0)`,
            redshift: `(STRPOS(${x}, ${s}) > 0)`, trino: `(STRPOS(${x}, ${s}) > 0)`, duckdb: `(STRPOS(${x}, ${s}) > 0)`, oracle: `(INSTR(${x}, ${s}) > 0)`, clickhouse: `(position(${x}, ${s}) > 0)` } as Dict)[t];
        }
        return `(${value(n)} = 1)`;
      }
      default: return `(${value(n)} = 1)`;                 // IF … THEN TRUE …
    }
  }
  /** TRUE / FALSE as 1 / 0, empty when it cannot be known. */
  const flag = (n: any): any => { const c = cond(n); return `CASE WHEN ${c} THEN 1 WHEN NOT ${c} THEN 0 END`; };
  const left = (x: any, n: number) => (lite || t === 'trino' || t === 'oracle' ? `SUBSTR(${x}, 1, ${n})` : t === 'clickhouse' ? `leftUTF8(${x}, ${n})` : `LEFT(${x}, ${n})`);
  /** YEAR, MONTH… of a day. */
  function datePart(fn: string, d: any) {
    if (fn === 'WEEKDAY') return ({ postgres: `CAST(EXTRACT(ISODOW FROM ${d}) AS INTEGER)`, mysql: `(WEEKDAY(${d}) + 1)`, sqlserver: `(DATEDIFF(day, '19000101', ${d}) % 7 + 1)`, snowflake: `DAYOFWEEKISO(${d})`,
      databricks: `(WEEKDAY(${d}) + 1)`, bigquery: `(MOD(EXTRACT(DAYOFWEEK FROM ${d}) + 5, 7) + 1)`, dixi: `((CAST(strftime('%w', ${d}) AS INTEGER) + 6) % 7 + 1)`,
      redshift: `(MOD(CAST(DATE_PART(dow, ${d}) AS INTEGER) + 6, 7) + 1)`, trino: `DAY_OF_WEEK(${d})`, duckdb: `CAST(EXTRACT(ISODOW FROM ${d}) AS INTEGER)`, oracle: `(TRUNC(${d}) - TRUNC(${d}, 'IW') + 1)`, clickhouse: `toDayOfWeek(${d})` } as Dict)[t];
    if (lite) {
      if (fn === 'QUARTER') return `((CAST(strftime('%m', ${d}) AS INTEGER) - 1) / 3 + 1)`;
      return `CAST(strftime('${{ YEAR: '%Y', MONTH: '%m', DAY: '%d' }[fn]}', ${d}) AS INTEGER)`;
    }
    if (t === 'postgres' || t === 'redshift' || t === 'duckdb') return `CAST(EXTRACT(${fn} FROM ${d}) AS INTEGER)`;
    if (t === 'oracle') return fn === 'QUARTER' ? `TO_NUMBER(TO_CHAR(${d}, 'Q'))` : `EXTRACT(${fn} FROM ${d})`;
    if (t === 'clickhouse') return `${({ YEAR: 'toYear', QUARTER: 'toQuarter', MONTH: 'toMonth', DAY: 'toDayOfMonth' } as Dict)[fn]}(${d})`;
    if (t === 'bigquery') return `EXTRACT(${fn} FROM ${d})`;
    if (t === 'sqlserver') return `DATEPART(${fn.toLowerCase()}, ${d})`;
    return `${fn}(${d})`;                                   // MySQL, Snowflake, Databricks, Trino
  }
  function dateAdd(unit: string, n: number, d: any) {
    if (unit === 'week') { unit = 'day'; n *= 7; }
    if (unit === 'quarter') { unit = 'month'; n *= 3; }
    if (lite) return `date(${d}, '${n >= 0 ? '+' : ''}${n} ${unit}s'${unit === 'day' ? '' : ", 'floor'"})`;     // floor: 31 January + 1 month = 28 February
    if (t === 'postgres' || t === 'duckdb') return `CAST(${d} + INTERVAL '${n} ${unit}' AS DATE)`;
    if (t === 'trino') return `DATE_ADD('${unit}', ${n}, ${d})`;
    if (t === 'clickhouse') return `add${({ day: 'Days', month: 'Months', year: 'Years' } as Dict)[unit]}(${d}, ${n})`;
    if (unit === 'day' && t === 'oracle') return `(${d} + (${n}))`;
    // Both have a rule of their own for the end of a month (28 February + 1 month = 31 March). Counted from the 1st, the day stays, or is the last one.
    if (t === 'oracle') { const first = `ADD_MONTHS(TRUNC(${d}, 'MM'), ${unit === 'year' ? n * 12 : n})`; return `LEAST(${first} + (${d} - TRUNC(${d}, 'MM')), LAST_DAY(${first}))`; }
    if (t === 'redshift' && unit !== 'day') { const first = `DATEADD(month, ${unit === 'year' ? n * 12 : n}, DATE_TRUNC('month', ${d}))`; return `CAST(LEAST(DATEADD(day, CAST(EXTRACT(DAY FROM ${d}) AS INTEGER) - 1, ${first}), LAST_DAY(${first})) AS DATE)`; }
    if (t === 'mysql') return `DATE_ADD(${d}, INTERVAL ${n} ${unit.toUpperCase()})`;
    if (t === 'bigquery') return `DATE_ADD(${d}, INTERVAL ${n} ${unit.toUpperCase()})`;
    if (t === 'databricks') return unit === 'day' ? `DATE_ADD(${d}, ${n})` : `ADD_MONTHS(${d}, ${unit === 'year' ? n * 12 : n})`;
    return `CAST(DATEADD(${unit}, ${n}, ${d}) AS DATE)`;    // SQL Server, Snowflake; days of Redshift
  }
  /** Whole days, or calendar months / years, from a to b. */
  function dateDiff(unit: string, a: any, b: any) {
    if (unit === 'year') return `(${datePart('YEAR', b)} - ${datePart('YEAR', a)})`;
    if (unit === 'month') return `((${datePart('YEAR', b)} - ${datePart('YEAR', a)}) * 12 + ${datePart('MONTH', b)} - ${datePart('MONTH', a)})`;
    return ({ postgres: `(${b} - ${a})`, mysql: `DATEDIFF(${b}, ${a})`, databricks: `DATEDIFF(${b}, ${a})`, bigquery: `DATE_DIFF(${b}, ${a}, DAY)`,
      trino: `DATE_DIFF('day', ${a}, ${b})`, duckdb: `DATE_DIFF('day', ${a}, ${b})`, clickhouse: `dateDiff('day', ${a}, ${b})`, oracle: `(${b} - ${a})`,
      dixi: `CAST(ROUND(julianday(${b}) - julianday(${a})) AS INTEGER)` } as Dict)[t] || `DATEDIFF(day, ${a}, ${b})`;
  }
  function round(x: any, n: any) { return t === 'postgres' ? `ROUND(CAST(${x} AS NUMERIC), ${n})` : `ROUND(${x}, ${n})`; }     // PostgreSQL rounds only NUMERIC to decimals
  /** The hour a date-time carries (0 for a plain date). */
  function hour(c: any) {
    return ({ postgres: `CAST(EXTRACT(HOUR FROM CAST(${c} AS TIMESTAMP)) AS INTEGER)`, bigquery: `EXTRACT(HOUR FROM CAST(${c} AS DATETIME))`, sqlserver: `DATEPART(hour, ${c})`,
      snowflake: `HOUR(CAST(${c} AS TIMESTAMP))`, dixi: `CAST(strftime('%H', ${c}) AS INTEGER)`,
      redshift: `CAST(EXTRACT(HOUR FROM CAST(${c} AS TIMESTAMP)) AS INTEGER)`, duckdb: `CAST(EXTRACT(HOUR FROM CAST(${c} AS TIMESTAMP)) AS INTEGER)`, trino: `HOUR(CAST(${c} AS TIMESTAMP))`, oracle: `EXTRACT(HOUR FROM CAST(${c} AS TIMESTAMP))`, clickhouse: `toHour(toDateTime64(${c}, 0))` } as Dict)[t] || `HOUR(${c})`;
  }
  /** A date level that comes round again (engine.PARTS), from the SQL of a date column. */
  const part = (level: string, c: any) => (level === 'hour' ? hour(c) : datePart(level === 'moy' ? 'MONTH' : 'WEEKDAY', o.bucket(t, c, 'day')));
  function call(n: Dict): any {
    if (n.fn === 'TODAY') return day(o.today);
    if (n.fn === 'HOUR') return hour(o.col(n.args[0].col));
    if (n.fn === 'DATEADD') return dateAdd(n.args[0].v, n.args[1].v, value(n.args[2]));
    if (n.fn === 'DATEDIFF') return dateDiff(n.args[0].v, value(n.args[1]), value(n.args[2]));
    if (['ISNULL', 'CONTAINS', 'STARTSWITH'].includes(n.fn)) return flag(n);
    const x = n.args.map(value);
    switch (n.fn) {
      case 'IFNULL': return `COALESCE(${x.join(', ')})`;
      case 'FLOOR': return `FLOOR(${x[0]})`;
      case 'CEILING': return `${t === 'sqlserver' || t === 'mysql' || t === 'postgres' ? 'CEILING' : 'CEIL'}(${x[0]})`;
      case 'LEFT': return left(x[0], n.args[1].v);
      case 'RIGHT': if (t === 'trino' || t === 'oracle') return `CASE WHEN LENGTH(${x[0]}) <= ${n.args[1].v} THEN ${x[0]} ELSE SUBSTR(${x[0]}, -${n.args[1].v}) END`;        // a text that is too short gives nothing there
        return t === 'clickhouse' ? `rightUTF8(${x[0]}, ${n.args[1].v})` : lite ? `SUBSTR(${x[0]}, -${n.args[1].v})` : `RIGHT(${x[0]}, ${n.args[1].v})`;
      case 'LENGTH': return t === 'sqlserver' ? `(LEN(${x[0]} + N'.') - 1)` : t === 'mysql' ? `CHAR_LENGTH(${x[0]})` : t === 'clickhouse' ? `lengthUTF8(${x[0]})` : `LENGTH(${x[0]})`;     // LEN ignores spaces at the end
      case 'UPPER': case 'LOWER': case 'TRIM': return t === 'clickhouse' && n.fn !== 'TRIM' ? `${n.fn.toLowerCase()}UTF8(${x[0]})` : `${n.fn}(${x[0]})`;
      case 'REPLACE': return `REPLACE(${x.join(', ')})`;
      case 'CONCAT': if (t === 'oracle') return `CASE WHEN ${x.map((p: any) => `${p} IS NOT NULL`).join(' AND ')} THEN ${x.join(' || ')} END`;       // it reads an empty part as ''
        return t === 'mysql' ? `CONCAT(${x.join(', ')})` : `(${x.join(t === 'sqlserver' ? ' + ' : ' || ')})`;        // empty when any part is empty
    }
    return datePart(n.fn, x[0]);
  }
  /** Any formula: a number, a text or a day; TRUE / FALSE as 1 / 0. */
  function value(n: Dict): any {
    switch (n.t) {
      case 'num': return n.v < 0 ? `(${n.v})` : String(n.v);
      case 'str': return str(n.v);
      case 'date': return day(n.v);
      case 'bool': return n.v ? '1' : '0';
      case 'col': return n.type === 'date' ? o.bucket(t, o.col(n.col), 'day') : n.type === 'boolean' ? flag(n) : o.col(n.col);
      case 'calc': return n.ast.t === 'op' || n.ast.t === 'neg' ? `(${value(n.ast)})` : value(n.ast);
      case 'agg': return o.aggSql(t, n.fn, n.row ? value(n.row) : o.col(n.col));
      case 'neg': return `(-${value(n.a)})`;
      case 'fn': return n.fn === 'abs' ? `ABS(${value(n.a)})` : round(value(n.a), n.n || 0);
      case 'op': if (n.op === '/' && o.double) return `(CAST(${value(n.a)} AS ${o.double}) / NULLIF(${value(n.b)}, 0))`;
        if (n.op === '/' && t === 'clickhouse') return `(toFloat64(${value(n.a)}) / NULLIF(toFloat64(${value(n.b)}), 0))`;
        return n.op === '/' ? `(${value(n.a)} * 1.0 / NULLIF(${value(n.b)}, 0))` : `(${value(n.a)} ${n.op} ${value(n.b)})`;
      case 'if': return `CASE ${n.cases.map((x: Dict) => `WHEN ${cond(x.c)} THEN ${value(x.v)}`).join(' ')}${n.e ? ` ELSE ${value(n.e)}` : ''} END`;
      case 'call': return call(n);
    }
    return flag(n);                                         // a comparison used as a value
  }
  function field(n: any) {
    if (typeOf(n) !== 'boolean') return value(n);
    const c = cond(n);
    return `CASE WHEN ${c} THEN ${str('Yes')} WHEN NOT ${c} THEN ${str('No')} END`;
  }
  return { value, field, part };
}
export { writer };
