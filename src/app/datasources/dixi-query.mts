// dixi-query.mts — runs ONE no-code query of a report package (a .sql file, or a Google
// Sheets range / a URL) and writes the result to OUT_DIR/<label>.json for the builder to read.
//
// Engine calls:  node --import preload.mjs dixi-query.mjs [--run-date=YYYY-MM-DD]
// with env:      DIXI_CONN  = decrypted connection (only this process sees it)
//                DIXI_QUERY = { label, sqlFile?, range?, path?, … } — the query entry in spec.json
//                OUT_DIR    = where to write the JSON
// Test mode:     --test  → prints one JSON line { ok, columns, sample, rows, ms } to stdout, writes no file.
//
// SQL may use {{run_date}} {{month_start}} {{prev_month_start}} {{year_start}} (+ {{rel_<code>_from|to}}) — replaced with
// the date of the period being built, so the same .sql file rebuilt for an old period still gives that period's numbers.

import type { Dict } from '../types/core.js';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { runQuery } from './dixi-connect.mjs';
import { logLines } from './connect-folder.js';

const arg = (k: any) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : ''; };
const TEST = process.argv.includes('--test');
// Explore mode (explore.js): runs the SQL the engine generated, prints one JSON line { ok, columns, rows, truncated, ms }.
// At most maxRows rows go back (the engine asks for one more than it shows, to know whether the result was cut).
const EXPLORE = process.argv.includes('--explore');

// The placeholders live in query/engine.js (shared with dashboards: «Last 12 months» → {{rel_l12_from}} / {{rel_l12_to}}).
const E = createRequire(import.meta.url)('../query/engine.js');
const dateVars = (runDate: string) => E.placeholders(runDate);
const fill = (s: string, v: any) => E.fillPlaceholders(s, v);
// {{from}} {{to}} {{prev_from}} {{prev_to}} (period.js): the engine works them out once per run, so every query of a report stops
// at the same moment. After the run the first and last date really returned go to DIXI_RANGE_FILE for the engine to embed.
const P = createRequire(import.meta.url)('../reports/period.js');
const periodVars = () => { try { return JSON.parse(process.env.DIXI_VARS || '{}'); } catch { return {}; } };

/** The engine reads the output line by line and keeps the last line of an error: a line break inside it (a column name of a workbook, the
 *  answer of a database) would cut off its start. */
const oneLine = (x: string) => String(x).replace(/\s+/g, ' ').trim();

async function main() {
  const conn = JSON.parse(process.env.DIXI_CONN || 'null');
  const q = JSON.parse(process.env.DIXI_QUERY || '{}');
  if (!conn) throw new Error('No connection (DIXI_CONN).');
  const v = { ...dateVars(arg('run-date')), ...periodVars() };
  const req = { ...q };
  if (q.sqlFile) req.sql = fill(fs.readFileSync(q.sqlFile, 'utf8'), v);
  else if (q.sql) req.sql = fill(q.sql, v);
  if (req.range) req.range = fill(req.range, v);
  if (req.path) req.path = fill(req.path, v);
  if (EXPLORE) {
    const result = await runQuery(conn, req);
    const limit = Math.min(Math.max(Number(q.maxRows) || 1000, 1), 20001);                    // query/facts.js joins up to 20,000 lines per table; the SQL itself has the LIMIT
    process.stdout.write(JSON.stringify({ ok: true, columns: result.columns, rows: result.rows.slice(0, limit), truncated: result.rows.length > limit, ms: result.meta.ms }) + '\n');
    return;
  }
  if (TEST && conn.type === 'sqlserver') req.limit = 20;
  else if (TEST && req.sql && conn.type !== 'gsheet' && conn.type !== 'http' && !/\b(limit\s+\d+|fetch\s+first\s+\d+\s+rows?\s+only)\s*;?\s*$/i.test(req.sql)) {
    req.sql = `SELECT * FROM (${req.sql.replace(/;\s*$/, '')}) dixi_test${conn.type === 'oracle' ? ' FETCH FIRST 20 ROWS ONLY' : ' LIMIT 20'}`;
  }
  // A folder of many files: the test stops starting files after 80 s and says so (connectors.js ends it at 120 s). A load reads them all.
  const result = await runQuery(conn, req, TEST ? { testMs: 80_000 } : undefined), many = result.folder;
  if (TEST) {
    process.stdout.write(JSON.stringify({ ok: true, columns: result.columns, sample: result.rows.slice(0, 10), rows: result.rows.length, ms: result.meta.ms, ...(many ? { folder: many } : {}) }) + '\n');
    return;
  }
  const label = String(q.label || 'data').replace(/[^A-Za-z0-9_-]/g, '_');
  if (many) logLines(many).forEach((x) => console.log(`[note] ${label}: ${oneLine(x)}`));
  const out = process.env.OUT_DIR;
  if (!out) throw new Error('OUT_DIR is not set.');
  fs.mkdirSync(out, { recursive: true });
  const outFile = path.join(out, `${label}.json`);
  const measured = P.measure(result.rows, q, process.env.DIXI_PERIOD_TZ || undefined);
  // Numbers this query contributes to the run log (runlog.js).
  const runlog = process.env.DIXI_LOG ? createRequire(import.meta.url)('../reports/runlog.js').compute(result.rows, JSON.parse(process.env.DIXI_LOG)) : null;
  // Asked for dates and got no row at all: the page must say «no data», not repeat the dates it asked for.
  const empty = !!q.time && !result.rows.length;
  // Repeated rows, totals, finished months… counted while the rows are here (reportchecks.js).
  let checked = null;
  if (process.env.DIXI_CHECKS) { try { checked = createRequire(import.meta.url)('../reports/reportchecks.js').compute(result.rows, JSON.parse(process.env.DIXI_CHECKS)); } catch (e) { console.log(`[dixi] ${label}: not counted: ${e.message}`); } }
  if ((measured || runlog || empty || checked) && process.env.DIXI_RANGE_FILE) {
    fs.mkdirSync(path.dirname(process.env.DIXI_RANGE_FILE), { recursive: true });
    fs.writeFileSync(process.env.DIXI_RANGE_FILE, JSON.stringify({ ...(measured || {} as Dict), ...(empty ? { empty: true } : {}), ...(runlog ? { values: runlog } : {}), ...(checked ? { checks: checked } : {}) }));
  }
  // Fixed shape for every source: the builder reads `rows` as an array of objects, `columns` to know the types.
  fs.writeFileSync(outFile, JSON.stringify({ meta: { ...result.meta, label, runDate: v.run_date, from: v.from, to: v.to, ...(measured ? { dataFrom: measured.from, dataUntil: measured.until } : {}), reportTitle: process.env.DIXI_REPORT_TITLE || undefined }, columns: result.columns, rows: result.rows }));
  console.log(`[dixi] ${label}: ${result.rows.length} rows from ${conn.type} «${conn.id}» in ${result.meta.ms} ms → ${path.basename(outFile)}`);
}

main().catch((e) => {
  if (TEST || EXPLORE) process.stdout.write(JSON.stringify({ ok: false, error: String(e && e.message || e).slice(0, 600),
    position: Number(e && e.position) || undefined, line: Number(e && e.lineNumber) || undefined }) + '\n');
  else console.error(`[dixi] ERROR: ${oneLine(e && e.message || e)}`);
  process.exit(1);
});
