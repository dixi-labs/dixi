// mquery.ts — looks at a Power Query (M) text without running it: which system the rows come from, which table, and what is done to
// them on the way. Also takes out what must not be kept: passwords and keys, rows typed into the file, names of people in paths.

import type { Level } from './dax.js';
import { higher } from './dax.js';

export interface Source { /** the name people know: «SQL Server» */ name: string; /** the kind of connection in Dixi, '' = none */ dixi: string; /** table, view or file */ object: string; /** SQL written inside the query */ sql: string }
export interface Steps { source: Source | null; /** other queries of the project it starts from */ from: string[]; level: Level; why: string[] }

// [function in M, name for people, connection type in Dixi]
const SYSTEMS: [RegExp, string, string][] = [
  [/^Sql\.Databases?$/, 'SQL Server', 'sqlserver'], [/^(Databricks|DatabricksMultiCloud)\./, 'Databricks', 'databricks'], [/^GoogleBigQuery\./, 'BigQuery', 'bigquery'], [/^Snowflake\./, 'Snowflake', 'snowflake'],
  [/^PostgreSQL\./, 'PostgreSQL', 'postgres'], [/^(MySQL|MariaDB)\./, 'MySQL / MariaDB', 'mysql'], [/^Oracle\./, 'Oracle', 'oracle'], [/^AmazonRedshift\./, 'Amazon Redshift', 'redshift'], [/^AmazonAthena\./, 'Amazon Athena', 'athena'],
  [/^ClickHouse\./, 'ClickHouse', 'clickhouse'], [/^(Trino|Starburst\w*)\./, 'Trino / Starburst', 'trino'], [/^(Fabric\.Warehouse|Lakehouse\.Contents)$/, 'Microsoft Fabric', ''],
  [/^GoogleSheets\./, 'Google Sheets', 'gsheet'], [/^SharePoint\./, 'SharePoint', 'excel365'],
  [/^(Odbc|OleDb|AdoDotNet)\./, 'ODBC', ''], [/^AnalysisServices\./, 'Analysis Services', ''], [/^(PowerBI|PowerPlatform)\.Dataflows$/, 'Power BI dataflow', ''], [/^(CommonDataService|Dataverse)\./, 'Dataverse', ''],
  [/^(Salesforce|SapHana|SapBusinessWarehouse|Teradata|DB2|Informix|Sybase|Access|Essbase|Impala|Hdfs|AzureStorage|AzureDataExplorer|Kusto|OData|Exchange|ActiveDirectory|GoogleAnalytics|Dynamics\w*|Facebook|Cube|Spark|Vertica|Exasol|Denodo|Dremio)\./, '', ''],
  [/^(Web\.(Contents|Page|BrowserContents))$/, 'Web address', 'http'], [/^(File|Folder)\.(Contents|Files)$/, 'File on a computer', 'dixi'],
];
const PLAIN = new Set(['TransformColumnTypes', 'RenameColumns', 'SelectColumns', 'RemoveColumns', 'ReorderColumns', 'PromoteHeaders', 'Buffer', 'RemoveColumnsOfType']);
const LIGHT = new Set(['SelectRows', 'AddColumn', 'Distinct', 'Sort', 'ReplaceValue', 'TransformColumns', 'FillDown', 'FillUp', 'Skip', 'FirstN', 'RemoveFirstN', 'RemoveLastN', 'RemoveRowsWithErrors', 'ReplaceErrorValues', 'DuplicateColumn', 'AddIndexColumn', 'CombineColumns', 'SplitColumn', 'FromRecords', 'FromRows', 'FromList', 'ToColumns', 'ColumnNames', 'RowCount', 'IsEmpty']);
const HEAVY: [string, RegExp][] = [['Joins tables', /^(NestedJoin|Join|ExpandTableColumn|ExpandRecordColumn|FuzzyNestedJoin|FuzzyJoin|AddJoinColumn)$/], ['Puts several tables under one another', /^(Combine|ExpandListColumn)$/], ['Groups rows', /^(Group|FuzzyGroup)$/], ['Turns rows into columns or back', /^(Pivot|Unpivot|UnpivotOtherColumns|UnpivotColumns|Transpose)$/]];

/** Texts out of the way, so that a word inside one is not taken for a function: "abc" → "0", "1"… and the texts. */
function split(m: string) {
  const texts: string[] = [];
  const code = m.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|(#?)"((?:[^"]|"")*)"/g, (s, hash, t) => { if (t === undefined) return ' '; texts.push(t.replace(/""/g, '"')); return `${hash}"${texts.length - 1}"`; });
  return { code, texts };
}
/** #(lf) is how M writes the end of a line inside a text. */
const unescape = (t: string) => t.replace(/#\(lf\)|#\(cr,lf\)|#\(cr\)/gi, '\n').replace(/#\(tab\)/gi, '  ');
const fileName = (p: string) => p.split(/[?#]/)[0].replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';

function steps(m: string): Steps {
  const { code, texts } = split(m), calls = [...code.matchAll(/\b([A-Z]\w*\.[A-Z]\w*)\s*\((?=([^()]*))/g)].map((x) => ({ fn: x[1], args: [...x[2].matchAll(/(?<!#)"(\d+)"/g)].map((a) => texts[Number(a[1])]) }));
  const why = new Set<string>(); let level: Level = 'ok', source: Source | null = null;
  const raise = (l: Level, text: string) => { level = higher(level, l); why.add(text); };
  for (const [re, name, dixi] of SYSTEMS) {
    const c = calls.find((x) => re.test(x.fn)); if (!c) continue;
    source = { name: name || c.fn.split('.')[0], dixi, object: '', sql: '' };
    if (dixi === 'http' && /^https:\/\/[^/]+\.sharepoint\.com\//i.test(c.args[0] || '')) Object.assign(source, { name: 'SharePoint', dixi: 'excel365' });
    if (['dixi', 'http', 'excel365'].includes(source.dixi)) source.object = fileName(c.args[0] || '');
    else {
      const nav = [...code.matchAll(/\b(Schema|Item|Name)\s*=\s*"(\d+)"/g)].map((x) => texts[Number(x[2])]);
      source.object = nav.filter((x, i) => nav.indexOf(x) === i).slice(0, 4).join('.');
      source.sql = texts.map(unescape).find((x) => /^\s*(--[^\n]*\n\s*)*(select|with)\b/i.test(x)) || '';
    }
    break;
  }
  // Rows typed into the report («Enter data») are packed into one long text.
  if (!source && /Binary\.(Decompress|FromText)|#table\s*\(|Table\.FromRows|Table\.FromRecords/.test(code)) source = { name: 'Typed into the report', dixi: 'dixi', object: '', sql: '' };
  for (const fn of new Set(calls.filter((c) => c.fn.startsWith('Table.')).map((c) => c.fn.slice(6)))) {
    if (PLAIN.has(fn)) continue;
    const heavy = HEAVY.find(([, re]) => re.test(fn));
    if (heavy) raise('review', heavy[0]); else if (LIGHT.has(fn)) { if (!(source && source.name === 'Typed into the report' && /^From/.test(fn))) raise('check', 'Filters, adds or cleans columns'); } else raise('review', 'Other steps in Power Query');
  }
  if (calls.some((c) => /^(R|Python)\.Execute$/.test(c.fn))) raise('review', 'Runs an R or Python script');
  if (/\bList\.Generate\b|\bFunction\.Invoke\b|=>/.test(code.replace(/\beach\b/g, ''))) raise('review', 'Uses functions of its own');
  const from = new Set<string>(); for (const x of code.matchAll(/#"(\d+)"|(?<![.\w"#])([\p{L}_][\p{L}\p{N}_]*)(?![\w.]*\s*[(=])/gu)) from.add(x[1] !== undefined ? texts[Number(x[1])] : x[2]);
  return { source, from: [...from], level, why: [...why] };
}

/** A text of Power Query fit to be kept: no typed-in rows, no passwords, keys or signatures, no name of a person in a path. */
function safe(m: string) {
  return m.replace(/(\b(?:password|pwd|secret|token|api[-_]?key|access[-_]?key|account[-_]?key|authorization|client[-_]?secret|signature)\b"?\s*[=,]\s*)"(?:[^"]|"")*"/gi, '$1"…"')
    .replace(/"((?:[^"]|"")*)"/g, (s, t) => (t.length > 300 && !/\s/.test(t.slice(0, 300)) ? '"…"' : s
      .replace(/(\bBearer |\bBasic )[\w.~+/=-]{8,}/gi, '$1…')
      .replace(/((?:password|pwd|secret|token|api[-_]?key|account[-_]?key|sig|signature)=)[^&;"]+/gi, '$1…')
      .replace(/(\\Users\\|\/Users\/|\/home\/)[^\\/"]+/gi, '$1…')))
    .slice(0, 20000);
}
/** …and without the values in it, for a person who does not want them to leave Dixi. Names of columns are values of a text too, so only the steps are left. */
function outline(m: string) { const { code } = split(m); return [...new Set([...code.matchAll(/\b([A-Z]\w*\.[A-Z]\w*)\s*\(/g)].map((x) => x[1]))]; }

export { steps, safe, outline };
