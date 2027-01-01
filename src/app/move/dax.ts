// dax.ts — looks at a DAX formula without calculating it: which fields and tables it names, and how much work it is to say the same
// in Dixi. Fixed rules, no guessing: a function this file does not know is never called easy.
//
//   ok      an aggregation or arithmetic: the same formula in Dixi
//   check   a condition, a comparison with another period, a calculation per row: has a plain counterpart, compare the numbers
//   review  the formula changes which rows are counted, or ranks, or looks things up: written again as SQL, a person reads it

export type Level = 'ok' | 'check' | 'review';
/** What makes the formula more than simple, for people. */
export interface Look { level: Level; why: string[]; names: [string, string][]; tables: string[]; functions: string[] }

const RANK: Record<Level, number> = { ok: 0, check: 1, review: 2 };
const words = (s: string) => s.split(' ');
const GROUPS: [Level, string, string[]][] = [
  ['ok', '', words('SUM AVERAGE MIN MAX COUNT COUNTA COUNTROWS COUNTBLANK DISTINCTCOUNT DISTINCTCOUNTNOBLANK DIVIDE ABS ROUND INT BLANK TRUE FALSE IF AND OR NOT ISBLANK COALESCE IFERROR CURRENCY CONVERT MEDIAN CEILING FLOOR TRUNC SIGN SQRT POWER')],
  ['ok', '', words('LEFT RIGHT MID LEN UPPER LOWER TRIM SUBSTITUTE CONCATENATE YEAR QUARTER MONTH DAY WEEKDAY WEEKNUM HOUR MINUTE DATE DATEDIFF TODAY NOW DATEVALUE EOMONTH EDATE VALUE SWITCH CONTAINSSTRING ROUNDUP ROUNDDOWN MOD')],
  ['check', 'Counts only some rows', words('CALCULATE KEEPFILTERS FILTER')],
  ['check', 'Compares or adds up periods', words('SAMEPERIODLASTYEAR DATEADD PARALLELPERIOD PREVIOUSDAY PREVIOUSWEEK PREVIOUSMONTH PREVIOUSQUARTER PREVIOUSYEAR NEXTDAY NEXTWEEK NEXTMONTH NEXTQUARTER NEXTYEAR TOTALWTD TOTALMTD TOTALQTD TOTALYTD DATESWTD DATESMTD DATESQTD DATESYTD DATESBETWEEN DATESINPERIOD FIRSTDATE LASTDATE STARTOFMONTH STARTOFQUARTER STARTOFYEAR ENDOFMONTH ENDOFQUARTER ENDOFYEAR STARTOFWEEK ENDOFWEEK')],
  ['check', 'Calculated row by row', words('SUMX AVERAGEX MINX MAXX COUNTX COUNTAX PRODUCTX MEDIANX RELATED')],
  ['check', 'Writes numbers as text', words('FORMAT UNICHAR FIXED')],
  ['check', 'Statistical function', words('STDEV.P STDEV.S STDEVX.P STDEVX.S VAR.P VAR.S PERCENTILE.INC PERCENTILE.EXC PERCENTILEX.INC PERCENTILEX.EXC GEOMEAN GEOMEANX LN LOG LOG10 EXP')],
  ['check', 'A calendar table', words('CALENDAR CALENDARAUTO')],
  ['review', 'Ignores the filters people chose', words('ALL ALLEXCEPT ALLSELECTED ALLNOBLANKROW ALLCROSSFILTERED REMOVEFILTERS')],
  ['review', 'Depends on what is selected', words('SELECTEDVALUE HASONEVALUE HASONEFILTER ISFILTERED ISCROSSFILTERED ISINSCOPE FILTERS VALUES DISTINCT SELECTEDMEASURE SELECTEDMEASURENAME ISSELECTEDMEASURE SELECTEDMEASUREFORMATSTRING FIRSTNONBLANK LASTNONBLANK FIRSTNONBLANKVALUE LASTNONBLANKVALUE')],
  ['review', 'Ranks or picks the top rows', words('RANKX RANK.EQ RANK TOPN TOPNSKIP ROWNUMBER')],
  ['review', 'Uses another relationship between the tables', words('USERELATIONSHIP CROSSFILTER TREATAS RELATEDTABLE')],
  ['review', 'Builds a table of its own first', words('SUMMARIZE SUMMARIZECOLUMNS ADDCOLUMNS SELECTCOLUMNS GROUPBY CURRENTGROUP GENERATE GENERATEALL GENERATESERIES CROSSJOIN UNION INTERSECT EXCEPT NATURALINNERJOIN NATURALLEFTOUTERJOIN DATATABLE ROW CALCULATETABLE SUBSTITUTEWITHINDEX DETAILROWS TABLEOF')],
  ['review', 'Looks at other rows', words('EARLIER EARLIEST OFFSET INDEX WINDOW ORDERBY PARTITIONBY MATCHBY MOVINGAVERAGE RUNNINGSUM PREVIOUS NEXT FIRST LAST COLLAPSE COLLAPSEALL EXPAND EXPANDALL')],
  ['review', 'Looks a value up', words('LOOKUPVALUE CONTAINS CONTAINSROW CONTAINSSTRINGEXACT SEARCH FIND PATH PATHITEM PATHITEMREVERSE PATHLENGTH PATHCONTAINS LOOKUP LOOKUPWITHTOTALS')],
  ['review', 'Joins texts of several rows', words('CONCATENATEX')],
  ['review', 'Depends on who is looking', words('USERPRINCIPALNAME USERNAME USEROBJECTID USERCULTURE CUSTOMDATA')],
];
const KNOWN = new Map<string, [Level, string]>(GROUPS.flatMap(([level, why, names]) => names.map((n): [string, [Level, string]] => [n, [level, why]])));
const KEYWORDS = new Set(['VAR', 'RETURN', 'IN', 'ASC', 'DESC', 'TRUE', 'FALSE', 'AND', 'OR', 'NOT', 'SKIP', 'DENSE', 'DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR', 'BOTH', 'NONE', 'ONEWAY', 'INTEGER', 'DOUBLE', 'STRING', 'BOOLEAN', 'DATETIME', 'CURRENCY', 'SECOND', 'MINUTE', 'HOUR', 'DEFINE', 'MEASURE', 'EVALUATE', 'ORDER', 'BY']);

interface Token { k: 'text' | 'table' | 'field' | 'word' | 'number' | 'op'; v: string }
const TOKEN = /\s+|\/\/[^\n]*|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|("(?:[^"]|"")*(?:"|$))|'((?:[^']|'')*)(?:'|$)|\[((?:[^\]]|\]\])*)(?:\]|$)|([\p{L}_][\p{L}\p{N}_.]*)|(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(&&|\|\||<>|<=|>=|==|[\s\S])/uy;
function tokens(dax: string): Token[] {
  const out: Token[] = []; TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(dax); m && m[0]; m = TOKEN.exec(dax)) {
    if (m[1] !== undefined) out.push({ k: 'text', v: m[1] });
    else if (m[2] !== undefined) out.push({ k: 'table', v: m[2].replace(/''/g, "'") });
    else if (m[3] !== undefined) out.push({ k: 'field', v: m[3].replace(/\]\]/g, ']') });
    else if (m[4] !== undefined) out.push({ k: 'word', v: m[4] });
    else if (m[5] !== undefined) out.push({ k: 'number', v: m[5] });
    else if (m[6] !== undefined) out.push({ k: 'op', v: m[6] });
  }
  return out;
}

/** `names`: [table or '', field] as written; `tables`: words that may be the name of a table (the caller knows which are). */
function look(dax: string): Look {
  const t = tokens(dax), names: Look['names'] = [], tables = new Set<string>(), functions = new Set<string>(), why = new Set<string>(), vars = new Set<string>();
  const inside: string[] = [], open: Record<string, number> = { CALCULATE: 0, FILTER: 0 };      // the functions around this place, and how many of these two
  let level: Level = 'ok', named = 0, nestedVar = false;
  const raise = (l: Level, text: string) => { if (RANK[l] > RANK[level]) level = l; if (text) why.add(text); };
  t.forEach((x, i) => {
    const next = t[i + 1], before = t[i - 1];
    if (x.k === 'word') {
      const up = x.v.toUpperCase();
      if (next && next.k === 'op' && next.v === '(' && !(KEYWORDS.has(up) && !KNOWN.has(up))) {
        functions.add(up);
        const known = KNOWN.get(up);
        if (!known) raise('review', `${up}: not a function this check knows`);
        else {
          raise(known[0], known[1]);
          // One condition is plain. A filter inside a filter depends on the order in which they apply.
          if (open[up] > 0) raise('review', 'Conditions inside conditions');
        }
      } else if (up === 'VAR') { if (next && next.k === 'word') vars.add(next.v.toLowerCase()); if (named) nestedVar = true; }
      else if (next && next.k === 'field') names.push([x.v, next.v]);
      else if (!KEYWORDS.has(up) && !vars.has(x.v.toLowerCase())) tables.add(x.v);
    } else if (x.k === 'table') { if (next && next.k === 'field') names.push([x.v, next.v]); else tables.add(x.v); }
    else if (x.k === 'field') { if (!(before && (before.k === 'table' || (before.k === 'word' && !KEYWORDS.has(before.v.toUpperCase()))))) names.push(['', x.v]); }
    else if (x.k === 'op') {
      if (x.v === '(') { const f = before && before.k === 'word' ? before.v.toUpperCase() : ''; inside.push(f); if (f) named++; if (f in open) open[f]++; }
      else if (x.v === ')') { const f = inside.pop(); if (f) named--; if (f && f in open) open[f]--; }
    }
  });
  if (nestedVar || vars.size > 4) raise('review', 'Calculates in several steps (VAR)');
  else if (vars.size) raise('check', 'Calculates in several steps (VAR)');
  return { level, why: [...why], names, tables: [...tables], functions: [...functions] };
}
/** The formula without the values written in it: «"North"» becomes «"…"». Names of fields and functions stay. */
function masked(dax: string) { return dax.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|--[^\n]*|'(?:[^']|'')*'|\[(?:[^\]]|\]\])*\]|"(?:[^"]|"")*"/g, (s) => (s[0] === '"' ? (s === '""' ? s : '"…"') : s[0] === "'" || s[0] === '[' ? s : '')); }

const higher = (a: Level, b: Level): Level => (RANK[a] >= RANK[b] ? a : b);
export { look, masked, tokens, higher };
