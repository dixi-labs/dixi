// dixi-query.mjs — runs ONE no-code query of a report package (a .sql file, or a Google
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
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { runQuery } from './dixi-connect.mjs';

const arg = (k) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : ''; };
const TEST = process.argv.includes('--test');
// Explore mode (explore.js): runs the SQL the engine generated, prints one JSON line { ok, columns, rows, truncated, ms }.
// At most maxRows rows go back (the engine asks for one more than it shows, to know whether the result was cut).
const EXPLORE = process.argv.includes('--explore');

// The placeholders live in query/engine.js (shared with dashboards: «Last 12 months» → {{rel_l12_from}} / {{rel_l12_to}}).
const E = createRequire(import.meta.url)('./query/engine.js');
const bienNgay = (runDate) => E.placeholders(runDate);
const thay = (s, v) => E.fillPlaceholders(s, v);
// {{from}} {{to}} {{prev_from}} {{prev_to}} (period.js): the engine works them out once per run, so every query of a report stops
// at the same moment. After the run the first and last date really returned go to DIXI_RANGE_FILE for the engine to embed.
const P = createRequire(import.meta.url)('./period.js');
const bienKy = () => { try { return JSON.parse(process.env.DIXI_VARS || '{}'); } catch { return {}; } };

async function main() {
  const conn = JSON.parse(process.env.DIXI_CONN || 'null');
  const q = JSON.parse(process.env.DIXI_QUERY || '{}');
  if (!conn) throw new Error('No connection (DIXI_CONN).');
  const v = { ...bienNgay(arg('run-date')), ...bienKy() };
  const req = { ...q };
  if (q.sqlFile) req.sql = thay(fs.readFileSync(q.sqlFile, 'utf8'), v);
  else if (q.sql) req.sql = thay(q.sql, v);
  if (req.range) req.range = thay(req.range, v);
  if (req.path) req.path = thay(req.path, v);
  if (EXPLORE) {
    const kq = await runQuery(conn, req);
    const toi = Math.min(Math.max(Number(q.maxRows) || 1000, 1), 5001);
    process.stdout.write(JSON.stringify({ ok: true, columns: kq.columns, rows: kq.rows.slice(0, toi), truncated: kq.rows.length > toi, ms: kq.meta.ms }) + '\n');
    return;
  }
  if (TEST && conn.type === 'sqlserver') req.limit = 20;
  else if (TEST && req.sql && conn.type !== 'gsheet' && conn.type !== 'http' && !/\blimit\s+\d+\s*;?\s*$/i.test(req.sql)) {
    req.sql = `SELECT * FROM (${req.sql.replace(/;\s*$/, '')}) dixi_test LIMIT 20`;
  }
  const kq = await runQuery(conn, req);
  if (TEST) {
    process.stdout.write(JSON.stringify({ ok: true, columns: kq.columns, sample: kq.rows.slice(0, 10), rows: kq.rows.length, ms: kq.meta.ms }) + '\n');
    return;
  }
  const label = String(q.label || 'data').replace(/[^A-Za-z0-9_-]/g, '_');
  const out = process.env.OUT_DIR;
  if (!out) throw new Error('OUT_DIR is not set.');
  fs.mkdirSync(out, { recursive: true });
  const dich = path.join(out, `${label}.json`);
  const do_ = P.measure(kq.rows, q, process.env.DIXI_PERIOD_TZ || undefined);
  // Numbers this query contributes to the run log (runlog.js).
  const so = process.env.DIXI_LOG ? createRequire(import.meta.url)('./runlog.js').compute(kq.rows, JSON.parse(process.env.DIXI_LOG)) : null;
  // Asked for dates and got no row at all: the page must say «no data», not repeat the dates it asked for.
  const trong = !!q.time && !kq.rows.length;
  // Repeated rows, totals, finished months… counted while the rows are here (reportchecks.js).
  let dem = null;
  if (process.env.DIXI_CHECKS) { try { dem = createRequire(import.meta.url)('./reportchecks.js').compute(kq.rows, JSON.parse(process.env.DIXI_CHECKS)); } catch (e) { console.log(`[dixi] ${label}: not counted: ${e.message}`); } }
  if ((do_ || so || trong || dem) && process.env.DIXI_RANGE_FILE) {
    fs.mkdirSync(path.dirname(process.env.DIXI_RANGE_FILE), { recursive: true });
    fs.writeFileSync(process.env.DIXI_RANGE_FILE, JSON.stringify({ ...(do_ || {}), ...(trong ? { empty: true } : {}), ...(so ? { values: so } : {}), ...(dem ? { checks: dem } : {}) }));
  }
  // Fixed shape for every source: the builder reads `rows` as an array of objects, `columns` to know the types.
  fs.writeFileSync(dich, JSON.stringify({ meta: { ...kq.meta, label, runDate: v.run_date, from: v.from, to: v.to, ...(do_ ? { dataFrom: do_.from, dataUntil: do_.until } : {}), reportTitle: process.env.DIXI_REPORT_TITLE || undefined }, columns: kq.columns, rows: kq.rows }));
  console.log(`[dixi] ${label}: ${kq.rows.length} rows from ${conn.type} «${conn.id}» in ${kq.meta.ms} ms → ${path.basename(dich)}`);
}

main().catch((e) => {
  if (TEST || EXPLORE) process.stdout.write(JSON.stringify({ ok: false, error: String(e && e.message || e).slice(0, 600) }) + '\n');
  else console.error(`[dixi] ERROR: ${e && e.message || e}`);
  process.exit(1);
});
