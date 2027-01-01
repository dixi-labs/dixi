// builds.ts — one refresh of one report, from its queries to the finished HTML file: the environment and the sandbox of the
// child processes, the shared query cache, the memory limit, the record of a run. When a refresh starts, and how many run at
// the same time, is decided in build-queue.js.

import type { Dict } from '../types/core.js';
import crypto = require('node:crypto');
import fs = require('node:fs');
import path = require('node:path');
import { spawn } from 'node:child_process';
import cockpit = require('../cockpit.js');
import dbx = require('../datasources/dbx.js');
import datamodel = require('./datamodel.js');
import connectors = require('../datasources/connectors.js');
import email = require('../delivery/email.js');
import rls = require('../access/rls.js');
import live = require('./live.js');
import reportmodel = require('./reportmodel.js');
import reportpage = require('./reportpage.js');
import appspec = require('./appspec.js');
import reportchecks = require('./reportchecks.js');
import lineage = require('../query/lineage.js');
import sources = require('./sources.js');
import draftreview = require('./draftreview.js');
import period = require('./period.js');
import queryspec = require('./queryspec.js');
import alerts = require('../delivery/alerts.js');
import runlog = require('./runlog.js');

export = (server: Dict) => {
  const {
    PRELOAD, ROOT, WORK, QUERY_TIMEOUT_MS, BUILD_TIMEOUT_MS, HEAP_MB, vnDate, state, htmlPath, note,
  } = server;

  // Report code only receives exactly the Databricks variables; it must NOT see DIXI_IDENTITY_KEY.
  // heapMb: heap cap of the child process — default CHILD_HEAP_MB; heavy reports declare their own `heapMb` in reports.json
  // (must be below the app's RAM cap so V8 stops the child process itself before the whole pod gets killed).
  // ── Query cache for CLOSED PERIODS (enabled 02.12.2026) ──────
  // `queries/databricks-config.mjs` already has a cache layer SHARED across all run-dates for
  // queries that only touch closed periods (LY, trend M-2…M-13). The app never passed the two variables that enable
  // it, so it had been dormant from 24.09.2026 until now.
  // Why it is worth enabling: a large report can run ~66 queries ONE AFTER ANOTHER, 44 of them only to build
  // the 14-month trend chart — closed months whose numbers cannot change, yet they were rescanned from
  // scratch on every build. Measured 02.12.2026: tab3 took 19 minutes out of the whole build's 28.
  //
  // The folder sits DIRECTLY in WORK, NOT in WORK/<id>: the cleanup in buildOne's `finally`
  // deletes `json`, `out` and `<id>/lv/<period>` — putting it there would wipe it on every build.
  // WORK is a temp disk, so the cache dies after every deployment. That is INTENDED at this first step: every
  // deployment becomes a clean recompute, so the 60-day expiry of frozen entries is never
  // actually that long. For more durability, store it on the volume — a separate task.
  const QCACHE_GLOBAL = path.join(WORK, '_qcache');
  fs.mkdirSync(QCACHE_GLOBAL, { recursive: true });

  /** Freeze cutoff: THE 1ST OF THE MONTH BEFORE the run-date (string 'YYYY-MM-DD').
   *  Queries whose max date is < this cutoff are reused across all run-dates.
   *  Computed from runDate, not from today: rebuilding an old period must freeze according to that period.
   *  Goes back a full month (not the start of the current month) because the source
   *  date table still gets reloaded — always rescanning the current month
   *  AND the month before lets a late backfill still make it in. */
  function freezeTime(runDate: string) {
    const [y, m] = String(runDate).split('-').map(Number);
    if (!y || !m) return '';   // odd date → return empty = freezing OFF
    return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
  }

  // The REAL heap cap of one build (08.12.2026: "let the app set the cap for each report").
  // Order: the level the admin set in the cockpit for this exact id (heaps.json book) → the level the package declares
  // (spec.heapMb / reports.json / report book) → for a preview, the level set for the original report →
  // CHILD_HEAP_MB. The upper cap is enforced AT INPUT (spec: cockpit.receivePackage ≤ 2500; cockpit: route /_heap ≤
  // HEAP_CEILING) — NOT enforced again here, because a large report may take 3072 from the source code's reports.json and run fine.
  // Previously a preview did NOT carry the package's heapMb (previewFromPkg ignored it), so it always ran at 800 MB:
  // a heavy preview died with SIGABRT twice although its package declared 2200.
  const HEAP_CEILING = 3072;
  function heapOf(r: Dict) {
    if (!r) return HEAP_MB;
    const heapSet = (id: string) => (cockpit.heapSetOf ? cockpit.heapSetOf(id) : 0);
    const mb = heapSet(r.id) || Number(r.heapMb) || (r.preview ? heapSet(r.id.replace(/-preview$/, '')) : 0) || HEAP_MB;
    return Math.max(256, mb);
  }

  function childEnv(extra: any, heapMb: any) {
    const e: Dict = { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: WORK, TMPDIR: WORK, NODE_OPTIONS: `--max-old-space-size=${heapMb || HEAP_MB}` };
    for (const k of ['DIXI_TZ', 'DIXI_TZ_OFFSET_MIN', 'DATABRICKS_HOST', 'DBX_WAREHOUSE_ID', 'DATABRICKS_CLIENT_ID', 'DATABRICKS_CLIENT_SECRET', 'HTTPS_PROXY', 'DIXI_FILES_MAX_FILES', 'DIXI_FILES_MAX_MB', 'DIXI_FILES_KEEP_MB', 'DIXI_FILES_MEMORY_MB']) if (process.env[k]) e[k] = process.env[k];
    return Object.assign(e, extra);
  }
  /** Sandbox for a package's OWN code (its .mjs queries), 15.12.2026. Package code is written by whoever uploads it
   *  (often an AI), so it must not reach what the app keeps for everyone else. Node's permission model limits it to:
   *  read the app code + its own package + this build's folder + the shared query cache; write only the last two;
   *  no child processes, no worker threads, no native add-ons. That shuts the doors that mattered: the app's own
   *  secrets in /proc/1/environ (same Unix user), the data folder (grants, connections, every other report's files),
   *  and other reports' build folders. The network stays open — queries need it.
   *  Off (an admin's choice on their own server): DIXI_PACKAGE_SANDBOX=0. Our own tools (dixi-query, inject, rls)
   *  are not sandboxed: they need the data folder and run no uploaded code. */
  const HOP_CAT = process.env.DIXI_PACKAGE_SANDBOX !== '0';
  function mergeCatalog(pkg: any, dir: string) {
    if (!HOP_CAT) return [];
    const tmp = path.join(dir, 'tmp');
    fs.mkdirSync(tmp, { recursive: true });
    fs.mkdirSync(QCACHE_GLOBAL, { recursive: true });
    return ['--permission', `--allow-fs-read=${ROOT}`, `--allow-fs-read=${pkg}`, `--allow-fs-read=${dir}`, `--allow-fs-read=${QCACHE_GLOBAL}`,
      `--allow-fs-write=${dir}`, `--allow-fs-write=${QCACHE_GLOBAL}`];
  }
  /** `ky` = the data period of this build. Required: when two periods of the same report run in
   *  parallel, `step` and `peakMb` must go into each build's own record, otherwise they trample
   *  each other — `buildSec` gets computed from the other period's start time, and the budget shrinks to the other period's peak. */
  // ── Per-BUILD records ────────────────────────────────────────────────────────
  // Before 01.12.2026 `startedAt` / `peakMb` / `step` sat directly on `state[id]`, i.e. ONE set for
  // the whole report. Building two periods at once made them trample each other. Now each build has a record in
  // `state[id].chay[period]`; the flat fields are still updated so old readers do not break.
  const runOf = (id: string, period: string | number) => ((state[id] || {} as Dict).chay || {} as Dict)[period];
  function openRun(id: string, period: string | number) {
    const s = state[id];
    s.chay = s.chay || {};
    s.chay[period] = { ky: period, startedAt: Date.now(), peakMb: 0, step: '' };
    return s.chay[period];
  }
  function closeRun(id: string, period: string | number) {
    const s = state[id];
    if (!s || !s.chay) return;
    delete s.chay[period];
    // If another period is still running the report stays «building» — the success branch above has already
    // set 'san-sang' for its own period.
    if (!Object.keys(s.chay).length) delete s.chay; else s.phase = 'dang-dung';
    s.step = gopStep(s);
    s.peakMb = runPeaks(id);
  }
  const runPeaks = (id: string) => Object.values<any>(((state[id] || {} as Dict).chay) || {})
    .reduce((a, l) => Math.max(a, Number(l.peakMb) || 0), 0);
  /** Child process of each build, KEPT OUTSIDE `state`. It cannot go into `state[id].chay`:
   *  `/_status` returns `JSON.stringify({...state[r.id], log: undefined})` — it drops `log` but
   *  not `chay`, and ChildProcess has circular references so JSON.stringify would throw. Kept
   *  here, every place that serializes `state` is safe, including ones someone adds later. */
  const procOf = new Map();   // "id|period" → ChildProcess
  /** One period shows the step as is; several periods spell out which period is at which step, otherwise
   *  the viewer thinks the report is jumping around between steps. */
  function gopStep(s: Dict) {
    const ks = Object.keys((s && s.chay) || {});
    if (!ks.length) return '';
    if (ks.length === 1) return s.chay[ks[0]].step || '';
    return ks.sort().map((k) => `${k.slice(8, 10)}/${k.slice(5, 7)}: ${s.chay[k].step || '…'}`).join(' · ');
  }

  function run(id: string, period: any, args: any, cwd: any, env: any, timeoutMs: number | undefined) {
    return new Promise<void>((resolve, reject) => {
      const p = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
      // Keep child processes by (report, period) pair, so `stopBuild()` kills exactly the requested build
      // and not another period of the same report running in parallel.
      procOf.set(`${id}|${period}`, p);
      let last = '';
      // "[measure] …" lines printed by preload.mjs (row count of each dataset, peak memory) are written to the report's log.
      const onData = (d: any) => {
        for (const l of String(d).split('\n')) {
          const t = l.trim(); if (!t) continue;
          const lv = runOf(id, period);
          if (t.startsWith('[measure]')) {
            const m = /peak memory (\d+) MB/.exec(t);
            if (m && lv) {
              lv.peakMb = Math.max(lv.peakMb || 0, Number(m[1]));
              // The flat `peakMb` is still kept: the status page and the cockpit UI read it.
              state[id].peakMb = runPeaks(id);
            }
            note(id, t.slice(0, 400));
          } else if (t.startsWith('[note] ')) note(id, t.slice(7, 407));    // dixi-query.mjs: something the report owner should read
          else if (/ExperimentalWarning|--trace-warnings/.test(t)) continue;       // Node about itself: it stood as the current step under the running report
          else {
            // COUNT the cache lines, do NOT write each one to the log: tab3 has ~66 queries, writing them all
            // would flush the 60 log lines and lose the `[measure]` lines too. The totals are merged into the
            // «done <step>» line in `buildOne` — that is DIRECT evidence of whether the cache hits or not,
            // instead of inferring it from timing. Measurements on 02.12.2026 showed inferring from timing is not
            // reliable: same December window, tab3 ran 587 · 128 · 450 seconds — Databricks' result cache
            // adds noise, so only the count «how many queries came from the cache» says anything.
            if (lv && (t.startsWith('[qcache]') || t.indexOf('→frozen') >= 0)) {
              lv.qc = lv.qc || { dongBang: 0, trongNgay: 0, ghiMoi: 0 };
              if (t.indexOf('hit FROZEN') >= 0) lv.qc.dongBang++;
              else if (t.indexOf('hit date') >= 0) lv.qc.trongNgay++;
              else if (t.indexOf('→frozen') >= 0) lv.qc.ghiMoi++;
            }
            last = t.slice(0, t.startsWith('[dixi] ERROR') ? 500 : 200);      // the reason names a file or a column: not cut in the middle
            if (lv) { lv.step = last; state[id].step = gopStep(state[id]); }
          }
        }
      };
      p.stdout.on('data', onData); p.stderr.on('data', onData);
      const timer = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`Timed out after ${Math.round(timeoutMs! / 60000)} minutes`)); }, timeoutMs);
      p.on('error', (e) => { clearTimeout(timer); reject(e); });
      p.on('exit', (code, sig) => {
        clearTimeout(timer);
        // Only delete if it is still OUR process: a later build of the same period may have overwritten it.
        if (procOf.get(`${id}|${period}`) === p) procOf.delete(`${id}|${period}`);
        code === 0 ? resolve() : reject(new Error(`exited with code ${code ?? sig}: ${last}`
          + (/ERR_ACCESS_DENIED/.test(last) ? '. Blocked by the package sandbox: package code may only read its own folder and write its output. It cannot start programs or workers (see DIXI_PACKAGE_SANDBOX).' : '')));
      });
    });
  }

  // Loader tag for html2canvas injected into report.html, from the same CDN the report's Chart.js uses.
  // Measured 28.11.2026: cdn.jsdelivr.net/npm/html2canvas@1.4.1 returns 200, 193 KB. Version pinned.
  // NOT bundled into the report package's vendor/: the zipped package should stay under 1 MB.
  // The second script exists only to NOT STAY SILENT when the CDN is blocked: then the template falls back to the SVG branch
  // and the images have off fonts/clipped text exactly as before 28.11.2026, so it must be said out loud.
  const H2C_MARK = Buffer.from('html2canvas.min.js');
  const THE_SCRIPT = Buffer.from('<script');
  const H2C_THE = Buffer.from(
    '<script src="https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js"></script>\n'
    + '<script>\n'
    + 'window.addEventListener(\'load\', function () {\n'
    + '  if (typeof window.html2canvas !== \'function\') {\n'
    + '    console.warn(\'[shot] html2canvas did NOT load → the Export PPTX button will use the fallback path: \'\n'
    + '      + \'off fonts, clipped text in narrow columns, less sharp. Check whether this machine can reach cdn.jsdelivr.net.\');\n'
    + '  }\n'
    + '});\n'
    + '</scr' + 'ipt>\n');

  /** Patch the freshly built `report.html`, TWO jobs, one read/write pass (the file is heavy, 17–43 MB):
   *    1. `fetch('/api/…')` → `fetch('../api/…')`
   *  2. inject the html2canvas loader tag if the package does not load it itself
   *  Returns { va, sot, h2c }.
   *
   *  WHY PATCH AFTER THE BUILD, rather than only fixing the template:
   *  The app may be served at <domain>/<sub-folder>/, with reports at
   *  <domain>/<sub-folder>/r/<id>. So '/api/pptx' goes to the DOMAIN ROOT and never reaches the
   *  app — the browser returns 404, which looks exactly like «route not there yet», so this bug is very easy to misdiagnose.
   *  checkPackage() requires every uploaded package to have exactly 1 builder/*.html, so EVERY PACKAGE carries
   *  its own template. Fixing a package in the source code only fixes the package bundled with the app,
   *  and a build only uses that package when the selected package is not on disk. Measured via _pkg_files:
   *  the selected packages of all three reports carry 5 absolute paths, and the template
   *  of one report is NOT in the app source code at all.
   *
   *  NO risk of matching inside embedded data: the base64 alphabet only has A–Z a–z 0–9 + / = —
   *  the pattern contains `(` and `'`, both OUTSIDE that alphabet, so it cannot match inside the payload, whether
   *  the file is 17 or 43 MB. Measured in practice: exactly 5 matches, the same as the number in the template.
   *
   *  This is a SHIM, not the root fix. The root is the template in the package. Keep it because it
   *  also fixes packages others upload later. It can be removed once every selected package uses
   *  relative paths — check by counting "fetch('/api/" in the packages via the _pkg_files route.
   *
   *  Works on a Buffer, not a string: report.html is 17–43 MB, reading it as a JS string
   *  doubles the memory (UTF-16). inject-lean.mjs only exists because pod memory is tight. */
  function patchReportHtml(file: any) {
    const OLD_CALL = Buffer.from("fetch('/api/");
    const NEW_CALL = Buffer.from("fetch('../api/");
    let buf = fs.readFileSync(file);
    const parts: any[] = [];
    let i = 0, va = 0, pos;
    while ((pos = buf.indexOf(OLD_CALL, i)) !== -1 && va < 500) {
      parts.push(buf.subarray(i, pos), NEW_CALL);
      i = pos + OLD_CALL.length;
      va++;
    }
    // A NEW Buffer, not overwritten in place: each replacement makes the file 2 bytes longer.
    if (va) {
      parts.push(buf.subarray(i));
      buf = Buffer.concat(parts);
    }

    // ── job 2: inject the html2canvas loader tag ───────────────────────────────────
    // The «⬇ Export PPTX» button captures tables as images. The template has TWO capture branches, chosen by
    // `typeof window.html2canvas === 'function'`: the html2canvas branch, and a FALLBACK branch that
    // serializes into an SVG foreignObject. But NO package loads html2canvas — searching for both script
    // tags and embedded copies (`function html2canvas`, `html2canvas=function`, `=factory`)
    // in the templates: 0 hits. The template author's own comment admits the slot was left
    // empty: «if html2canvas is vendored into the builder later, it will be used automatically».
    // → the fallback branch runs on EVERY export, SILENTLY. Images come out with off fonts, clipped text in narrow columns
    // (the copy gets a fixed `width:<w>px`) and less sharp. It was caught only because a person LOOKED at
    // the images, not because the app reported anything — exactly the kind of breakage nobody sees.
    //
    // Injected here rather than fixing the template, for the same reason as the path part above: the predeclared reports
    // run UPLOADED packages (both are v2), not the packages in the app source code, and for `006`
    // the template only exists in the uploaded package. Fixing pkg/ means fixing something nobody uses.
    //
    // Only inject WHEN NOT ALREADY THERE (look for `html2canvas.min.js`): packages that load it themselves are skipped, otherwise
    // it would load twice. Injected before the FIRST <script> tag so html2canvas is present before
    // the builder's big code block.
    let h2c = 'da-co-san';
    if (buf.indexOf(H2C_MARK) === -1) {
      const markAt = buf.indexOf(THE_SCRIPT);
      if (markAt === -1) {
        h2c = 'khong-tim-duoc-cho-chen';
      } else {
        buf = Buffer.concat([buf.subarray(0, markAt), H2C_THE, buf.subarray(markAt)]);
        h2c = 'da-chen';
      }
    }

    if (va || h2c === 'da-chen') fs.writeFileSync(file, buf);

    // The patch pattern above only catches SINGLE QUOTES. Anyone writing `fetch("/api/…")` or a template literal
    // slips through, and PPTX breaks SILENTLY because a 404 looks exactly like «route not there yet». So recount on the
    // patched copy and speak up if any remain — even when 0 were patched, because that is the case most
    // worth knowing. `('../api/` does NOT match itself again: after the quote comes `.`, not `/`.
    //
    // There MUST be an OPENING PARENTHESIS before the quote. Measured on the three reports being served 27.11.2026
    // (three reports of 17 MB, 41 MB, 2.8 MB): a quote-only pattern counted 6, the parenthesis
    // pattern counted exactly 5 call sites. The 6th was a COMMENT line in the template itself
    // («the app has no authentication yet so anyone with the link can still call `/api/data/...`»), not
    // a call site. Keeping the loose pattern would show a false warning on every build of those three reports
    // — and a warning that cries wolf is a warning nobody reads anymore.
    let left = 0;
    for (const quoted of ["('/api/", '("/api/', '(`/api/']) {
      const m = Buffer.from(quoted);
      let j = 0, p2;
      while ((p2 = buf.indexOf(m, j)) !== -1) { left++; j = p2 + m.length; }
    }
    return { va, sot: left, h2c };
  }

  /** Build one version. `runDate` = its key: a day, or a day + scheduled time. `job` = { asOf, slot, by, giu } from the queue.
   *  The last argument is what the queue knows: the runs going on now, the newest period of a report, and whether this run is
   *  the one that sends the e-mail.
   *  → { ket: 'ok' | 'loi' | 'dung', partial } for the scheduler (afterRun). */
  async function buildOne(r: Dict, runDate: string, job: Dict, { running, newestPeriod, mailReport }: any) {
    job = job || {};
    const periodDay = period.dayPart(runDate);
    const s = state[r.id];
    // A SEPARATE work folder per period. Before 01.12.2026 the whole report shared `WORK/<id>/json`
    // and `/out`, and every build wiped them at BOTH start and end — two periods running in parallel
    // meant the later build deleted the earlier build's query output, or worse, built from mixed data of
    // two periods. Separate folders are a REQUIREMENT for running in parallel, not a nicety.
    const dir = path.join(WORK, r.id, 'lv', runDate);
    const json = path.join(dir, 'json'), out = path.join(dir, 'out');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(json, { recursive: true }); fs.mkdirSync(out, { recursive: true });
    const lv = openRun(r.id, runDate);
    // Result of this build, so `finally` records it correctly in the history book. Default 'loi': leaving by
    // any path that does not pass through the two reset points below really is a failed build.
    let outcome = 'loi', partial = false;
    Object.assign(s, { phase: 'dang-dung', startedAt: lv.startedAt, error: '', lastTryDate: vnDate() });
    note(r.id, `started build for ${runDate}`);
    try {
      // The activated version, else the package in the app source code; a preview has its own folder. A version in use that cannot be
      // found stops the run: readers keep the last numbers instead of getting those of another version.
      const pkg = await cockpit.packageForBuild(r), closed = cockpit.closedVersion(r.id);      // closed: as of this package, also when another is published meanwhile
      const spec = period.mark(JSON.parse(fs.readFileSync(path.join(pkg, 'spec.json'), 'utf8').replace(/^\uFEFF/, '')), (f: string) => fs.readFileSync(path.join(pkg, f), 'utf8'));
      const readAt = lv.startedAt || Date.now(), cutoffAt = job.asOf || readAt;   // one cut-off for every query of this run
      const rangeFile = (q: Dict) => path.join(dir, 'range', `${q.label}.json`);
      const seconds: Dict = {};                               // seconds per query, for the Data tab
      const questions: any[] = [];                                // the questions asked: runs are compared only while these stay the same
      for (const q of spec.queries) {
        const t0 = Date.now();
        note(r.id, `running query ${q.label}`);
        // Connections are declared on the Connections page. .sql files / range / path have no package code, so
        // dixi-query.mjs runs them; .mjs files run as before, only DIXI_CONN + DATABRICKS_* are added.
        // async: a signed-in connection fetches a fresh access token. Its result (and the query's) feeds the Status
        // column of the Connections page (connectors.markUsed).
        let connEnv: Dict = ({} as any);
        try { connEnv = q.connection ? await connectors.envFor(q.connection) : {}; }
        catch (e) { connectors.markUsed(q.connection, false, { report: r.id, error: e.message }); throw e; }
        if (q.connection) note(r.id, `query ${q.label} uses connection «${q.connection}»`);
        const noScript = !q.file || q.file.endsWith('.sql');
        const command = noScript
          ? ['--import', PRELOAD, path.join(ROOT, 'datasources', 'dixi-query.mjs'), `--run-date=${periodDay}`]
          : mergeCatalog(pkg, dir).concat(['--import', PRELOAD, path.basename(q.file), `${spec.run_arg || '--run-date'}=${periodDay}`]);
        // Its own home and temp folder inside this build's folder (the sandbox lets it write nowhere else).
        if (!noScript && HOP_CAT) Object.assign(connEnv, { HOME: path.join(dir, 'tmp'), TMPDIR: path.join(dir, 'tmp') });
        if (noScript) connEnv.DIXI_REPORT_TITLE = String(r.title || r.id);
        if (period.declared(spec)) connEnv.DIXI_VARS = JSON.stringify(period.vars(period.range(spec, q, periodDay, cutoffAt)));
        if (noScript && q.connection) Object.assign(connEnv, { DIXI_RANGE_FILE: rangeFile(q), DIXI_PERIOD_TZ: period.tzOf(spec) });
        if (noScript && q.connection) {
          const sql = q.file ? fs.readFileSync(path.join(pkg, q.file), 'utf8').replace(/^\uFEFF/, '') : String(q.range || q.path || '');
          questions.push(`${q.label}\n${sql}`);
          try { connEnv.DIXI_CHECKS = JSON.stringify(reportchecks.planFor(spec, q, q.file ? lineage.read(sql, connectors.typeOf(q.connection)) : null)); }
          catch (e) { note(r.id, `query ${q.label} is not checked: ${e.message}`); }
        }
        const logDefs = (spec.log || []).filter((x: Dict) => x.query === q.label);
        if (noScript && logDefs.length) connEnv.DIXI_LOG = JSON.stringify(logDefs);
        if (noScript) connEnv.DIXI_QUERY = queryspec.forChild(q, pkg);
        const proc = run(r.id, runDate, command,
          noScript ? pkg : path.join(pkg, path.dirname(q.file)), childEnv(Object.assign(connEnv, { OUT_DIR: json, QCACHE_DIR: path.join(dir, 'qq'),
            QCACHE_GLOBAL_DIR: QCACHE_GLOBAL, QCACHE_FREEZE_BEFORE: freezeTime(periodDay),
            // 7-day expiry for FROZEN entries. `databricks-config.mjs` defaults to 60 days — too long:
            // the cache is keyed by SQL and does NOT know whether the source table changed, so a late
            // correction to a month OLDER than last month would not be picked up. With 7 days it is sure to come in
            // within a week without anyone stepping in, and it still skips ~6 of the week's 7 cold builds
            // — nearly all of the benefit.
            // Do NOT rely on "WORK is a temp disk so the cache dies on every deployment" as the brake: today
            // the app shipped 5 versions so it happened to brake, but once the release pace slows the brake disappears
            // while the risk stays.
            // ⚠ TRAP: `(parseInt(env || '60') || 0) * 86400000` then `if (TTL > 0 && expired)`.
            // Setting '0' or a junk string DISABLES the expiry check entirely → the cache lives forever, the exact OPPOSITE
            // of "expire immediately". To turn freezing off, drop QCACHE_FREEZE_BEFORE; do not touch this.
            QCACHE_GLOBAL_TTL_DAYS: '7' }), heapOf(r)), QUERY_TIMEOUT_MS);
        if (q.connection) {
          try { await proc; connectors.markUsed(q.connection, true, { report: r.id }); }
          catch (e) { connectors.markUsed(q.connection, false, { report: r.id, error: e && e.message }); throw e; }
        } else await proc;
        const liveRun = runOf(r.id, runDate);
        const qc = liveRun && liveRun.qc;
        if (liveRun) liveRun.qc = null;                      // reset the count for the next step
        seconds[q.label] = Math.round((Date.now() - t0) / 100) / 10;
        note(r.id, `done ${q.label} in ${Math.round((Date.now() - t0) / 1000)} seconds`
          + (qc ? ` · cache ${qc.dongBang} frozen + ${qc.trongNgay} same-day, ${qc.ghiMoi} newly written` : ''));
      }
      const noData = appspec.noQueries(spec);                                       // an app that is only its page
      if (!noData && !fs.readdirSync(json).some(f => f.endsWith('.json'))) throw new Error('The queries produced no output.');
      note(r.id, 'building report.html');
      // The memory-saving embedder (inject-lean.mjs) replaces the package's generate-report.mjs: same template, same payload
      // format, but it does not keep every JSON file in memory at once (the original needs ~1 GB, over the sandbox cap).
      const mismatch = reportpage.columnsError(spec, json);
      if (mismatch) throw new Error(mismatch);
      const templatePage = reportmodel.template(spec, reportpage.builderFile(spec, pkg, path.join(dir, 'page')), path.join(dir, 'tpl'));   // with the definitions behind each ⓘ
      const jsonMb = Math.round(fs.readdirSync(json).filter(f => f.endsWith('.json')).reduce((n, f) => n + fs.statSync(path.join(json, f)).size, 0) / 1048576);
      // This period's data model, read from the VERY JSON files the queries just produced — this is the ONLY
      // place where dataset names, row counts, columns and the `meta` block (Databricks source,
      // formulas) are still visible. After the embed step the data is gzip+base64; reopening it wastes memory.
      // Streamed scan (datamodel.js), NO JSON.parse: one dataset of a large report measured 275 MB.
      // A failure only loses the data model table; it must never break the build.
      let dataModel: Dict | null = null;
      try {
        const tModel = Date.now();
        dataModel = datamodel.scanJsonDir(json);
        if (dataModel) {
          dataModel.giay = seconds;
          note(r.id, `read data model: ${dataModel.tep.length} files, `
            + `${dataModel.tep.reduce((n: number, t: Dict) => n + (t.bo || []).length, 0)} datasets, ${Date.now() - tModel} ms`);
        }
      } catch (e) { note(r.id, `could not read data model: ${e.message}`); }
      // Row-level security: every data file must be declared and carry its scope column. A failure here FAILS the
      // build (nothing is saved), so an undeclared dataset can never be served to everyone (the row-level security design notes).
      const rlsCfg = rls.cfgFromSpec(spec);
      let rlsScan = null;
      if (rlsCfg) {
        note(r.id, `row-level security: checking datasets against scope «${rlsCfg.dimensions.join(' + ')}»`);
        rlsScan = await rls.scan(r.id, json, rlsCfg, heapOf(r), path.join(dir, 'rls'));   // also pre-splits the data by scope value
        note(r.id, `row-level security: ${Object.keys(rlsScan.rows || {}).length} datasets declared, ${Array.isArray(rlsScan.values) ? `${rlsScan.values.length} scope values` : Object.entries<any>(rlsScan.values || {}).map(([k, v]) => `${v.length} of ${k}`).join(', ')}`);
      }
      const measuredMs: Dict = {};
      for (const q of spec.queries) { try { measuredMs[q.label] = JSON.parse(fs.readFileSync(rangeFile(q), 'utf8')); } catch (e) { /* not measured */ } }
      const periodInfo = period.payload(spec, runDate, readAt, measuredMs, cutoffAt);   // null for a report without a connection
      if (periodInfo) note(r.id, periodInfo.text);
      const logValues = Object.assign({}, ...Object.values(measuredMs).map((x) => x.values || {}));
      const numbersRow = periodInfo && Object.keys(logValues).length ? { key: runDate, kind: job.slot ? 'scheduled' : periodDay < newestPeriod(r).slice(0, 10) ? 'past' : 'hand', readAt: periodInfo.readAt, ...(periodInfo.partial ? { partial: true } : {}), v: logValues } : null;
      const pageInfo = periodInfo && numbersRow && !spec.rls ? Object.assign({}, periodInfo, { log: runlog.embed(r.id, numbersRow), logNames: Object.fromEntries(spec.log.map((x: Dict) => [x.id, x.name || x.id])) }) : periodInfo;
      await run(r.id, runDate, ['--import', PRELOAD, path.join(ROOT, 'reports', 'inject-lean.mjs'), json, '--output', out], pkg,
        childEnv(Object.assign({ BUILDER_TEMPLATE: templatePage }, noData ? { DIXI_NO_DATA: '1' } : {}, pageInfo ? { DIXI_PERIOD: JSON.stringify(pageInfo) } : {}), heapOf(r)), BUILD_TIMEOUT_MS);
      const built = path.join(out, 'report.html');
      // statSync MUST come after: the patch makes the file 2 bytes longer per replacement.
      const va = patchReportHtml(built);
      if (va.va) note(r.id, `patched ${va.va} absolute API paths in report.html (/api/… → ../api/…) — see patchReportHtml`);
      if (va.sot) note(r.id, `WARNING: ${va.sot} absolute «/api/…» paths remain that do NOT match the pattern \`fetch('/api/\` `
        + '— the Export PPTX button of this report may still be broken. See patchReportHtml in builds.js.');
      // Say it EVEN WHEN not injecting: «already there» is good news, but silence cannot be told
      // apart from «forgot to inject» — and forgetting to inject is exactly the bug that lived for weeks.
      if (va.h2c === 'da-chen') note(r.id, 'injected the html2canvas loader tag into report.html — the Export PPTX button uses the standard capture branch, no more fallback');
      else if (va.h2c === 'da-co-san') note(r.id, 'html2canvas already in the package — not injected');
      else note(r.id, `WARNING: could not inject html2canvas (${va.h2c}) — the Export PPTX button will use the fallback path, with off fonts and clipped text`);
      if (live.hasDirect(spec)) live.addAgent(built, lv.startedAt || Date.now());   // keeps scroll / filters across live reloads
      const st = fs.statSync(built);
      partial = !!(periodInfo && periodInfo.partial);
      cockpit.savePeriod(r.id, runDate, built, '', 0, periodInfo, { slot: job.slot || '', by: job.slot ? '' : job.by || '', giu: job.giu, so: numbersRow, closed });
      try {
        const measuredCounts = Object.fromEntries(Object.entries(measuredMs).filter(([, x]) => x.checks).map(([k, x]) => [k, x.checks]));
        if (Object.keys(measuredCounts).length) {
          const checked = reportchecks.after(r.id, spec, { key: runDate, at: Date.now(), pkg: crypto.createHash('sha1').update(questions.sort().join('\n')).digest('hex').slice(0, 12), stats: measuredCounts }, cockpit.activePeriod(r.id) === runDate);
          checked.forEach((x: Dict) => note(r.id, `check: ${x.title}. ${x.detail}`));
        }
      } catch (e) { note(r.id, `the numbers could not be checked: ${e.message}`); }
      if (!r.preview && numbersRow) runlog.append(r.id, numbersRow);   // into the data-period store + set as the official build
      // Alerts look at the version people now see; they run on their own, a slow Telegram never holds a refresh.
      if (!r.preview && cockpit.activePeriod(r.id) === runDate) alerts.after(r.id, runDate, partial).then((ds: any[]) => ds.forEach((x: Dict) => note(r.id, `alert sent: ${x.id} (${x.kind})`)));
      // Keep this period's JSON for filtering at serve time. savePeriod has just removed the old kept data, so a
      // failure here leaves scoped viewers refused (never served the full file) until the next build.
      if (rlsCfg) {
        await rls.keep(r.id, runDate, path.join(dir, 'rls'), templatePage, rlsCfg, rlsScan);
        note(r.id, 'row-level security: kept the period data for per-viewer filtering');
        if (cockpit.activePeriod(r.id) === runDate) {
          const n = rls.prewarm(r.id, runDate);
          if (n) note(r.id, `row-level security: preparing ${n} filtered view(s) in the background`);
        }
      }
      // Direct queries (live.js): keep the import queries' JSON so opening the report re-runs only the direct ones.
      // A failure only costs live refresh until the next build; the period itself is saved.
      try { live.keep(r.id, spec, json); } catch (e) { note(r.id, `live refresh: could not keep the import data: ${e.message}`); }
      if (dataModel) cockpit.saveModel(r.id, runDate, dataModel);   // models.json book, shown in the Data model tab
      // Time and peak come from THIS build's own record, not the flat fields — the flat fields
      // may carry numbers from another period running in parallel. `step` is recomputed by `closeRun`.
      Object.assign(s, { phase: 'san-sang', builtAt: Date.now(), builtFor: runDate, bytes: st.size,
        buildSec: Math.round((Date.now() - lv.startedAt) / 1000), dataMb: jsonMb, builtPeakMb: lv.peakMb || 0 });
      outcome = 'ok';
      sources.afterPreview(r);                          // a preview: ask the source whether its join keys repeat, before Publish
      draftreview.afterPreview(r);                      // … and compare its numbers with the published ones
      // «After every refresh» e-mails go out once per period, for the published report only (never for a preview build).
      // With several runs a day only the last one is sent: three e-mails a day is how people stop reading them.
      if (!r.preview && cockpit.activePeriod(r.id) === runDate && mailReport(r.id, job)) { try { email.afterBuild(r.id); } catch (e) { note(r.id, `e-mail: ${e.message}`); } }
      note(r.id, `done period ${runDate}, ${Math.round(st.size / 1048576)} MB (raw data ${jsonMb} MB, `
        + `${Math.round(s.buildSec / 60)} minutes, peak memory ${s.builtPeakMb} MB)`);
      // Store on the volume so it survives the next restart. A failure is only logged —
      // the report is already built; storage problems must not break this build.
      if (dbx.enabled()) {
        await dbx.putPeriod(r.id, runDate, cockpit.periodPath(r.id, runDate));
        await dbx.putState(r.id, {
          activePeriod: s.activePeriod, builtAt: s.builtAt, builtFor: s.builtFor, bytes: s.bytes,
          buildSec: s.buildSec, dataMb: s.dataMb, builtPeakMb: s.builtPeakMb,
        });
      }
    } catch (e) {
      // A manual stop is NOT an error: setting `phase: 'loi'` and a red `error` would leave the user unable to
      // tell «I pressed stop» from «the query broke», and then hunt for a cause that does not exist.
      const stoppedByHand = !!(lv && lv.huy);
      const hasBuild = fs.existsSync(htmlPath(r.id));
      Object.assign(s, {
        phase: hasBuild ? 'san-sang' : (stoppedByHand ? 'chua-dung' : 'loi'),
        error: stoppedByHand ? '' : String(e.message || e).slice(0, 400), step: '',
      });
      outcome = stoppedByHand ? 'dung' : 'loi';
      note(r.id, stoppedByHand ? `period ${runDate}: STOPPED on request` : `ERROR: ${s.error}`);
    } finally {
      // ONE history line for this build, whether it finished or failed. It must be in `finally`: the two branches above
      // exit differently; putting it in one branch loses half the lines. A failure to write the book is only logged —
      // the build is already done; bookkeeping must not break it.
      try {
        const j = running.get(`${r.id}|${runDate}`) || {};
        cockpit.logBuild({
          id: r.id, ky: runDate, batDau: lv.startedAt || j.batDau || 0, xong: Date.now(),
          giay: lv.startedAt ? Math.round((Date.now() - lv.startedAt) / 1000) : 0,
          mb: outcome === 'ok' ? (s.dataMb || 0) : 0,
          dinhMb: lv.peakMb || 0, by: j.by || '', ket: outcome,
          loi: outcome === 'loi' ? (s.error || '') : '',
        });
      } catch (e) { console.log(`[${r.id}] could not write the build history book: ${e.message}`); }
      // Delete the whole folder of THIS BUILD (including `qq`); do not touch builds of other periods that are running.
      fs.rmSync(dir, { recursive: true, force: true });
      closeRun(r.id, runDate);
    }
    return { ket: outcome, partial };
  }

  return {
    HEAP_CEILING, heapOf, childEnv, runOf, procOf, patchReportHtml, buildOne,
  };
};
