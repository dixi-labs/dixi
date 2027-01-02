// server-routes/report.ts — the report itself: /r/<id>, its live status and the Excel download.

import type { Dict, User } from '../types/core.js';
import crypto = require('node:crypto');
import fs = require('node:fs');
import path = require('node:path');
import cockpit = require('../cockpit.js');
import exportx = require('../reports/exportx.js');
import brandmark = require('../system/brandmark.js');
import branding = require('../system/branding.js');
import rls = require('../access/rls.js');
import live = require('../reports/live.js');
import closedframe = require('../lib/closedframe.js');
import detail = require('../query/detail.js');
import assistant = require('../ai/assistant.js');

export = (server: Dict) => {
  const {
    SANDBOX_CSP, canSandbox, REPORTS, esc, vnStamp, state, note, fileForUser, PHASE, page, slotsToday,
  } = server;

  const logServe = (o: Dict) => cockpit.logOpen(o);

  // Pre-compress a .gz copy of the report, in the BACKGROUND after the first open: the first viewer does not
  // wait for compression, later viewers download a lighter copy (~25–30 % for the builder's base64 payload).
  // The app has only 1 CPU, so only one file is compressed at a time.
  const gzipping = new Set<any>();
  function ensureGz(src: any, dst: any) {
    if (gzipping.size || gzipping.has(dst)) return;
    // A .gz OLDER than the report is useless: the serving branch compares mtime, and when it is stale skips it and serves the
    // raw file. This used to only ask "does the file exist", so after the FIRST rebuild the old
    // .gz stayed there and the report was never recompressed — compression died silently, with no warning.
    // Fresh also means it holds the current «Powered by Dixi» tail (brandmark.gzOk reads the gzip trailer's size).
    try {
      if (brandmark.gzOk(dst, fs.statSync(src))) return;   // still fresh
      fs.rmSync(dst, { force: true });
    } catch (e) { /* no .gz yet, compress now */ }
    gzipping.add(dst);
    const tmp = `${dst}.part`;
    const t0 = Date.now();
    const out = fs.createWriteStream(tmp);
    brandmark.gzipTo(src, out).on('error', (e) => out.destroy(e));
    out.on('finish', () => {
      try {
        fs.renameSync(tmp, dst);
        console.log(`[gz] ${path.basename(dst)}: ${Math.round(fs.statSync(dst).size / 1048576)} MB in ${Math.round((Date.now() - t0) / 1000)} seconds`);
      } catch (e) { console.log(`[gz] error: ${e.message}`); }
      gzipping.delete(dst);
    });
    out.on('error', (e) => { console.log(`[gz] error: ${e.message}`); fs.rmSync(tmp, { force: true }); gzipping.delete(dst); });
  }


  // Live frame status (live.js): fetches today's numbers again when the copy is older than the ttl (force = the frame's
  // Refresh button), then says when it last checked and when the data last changed. Same view rule as /r/<id>.
  function liveStatus({ url, user, send }: any, mLive: string[]) {
    if (!cockpit.canOpen(user, mLive[1])) return send(403, 'application/json', JSON.stringify({ error: 'No access to this report.' }));
    return live.ensureFresh(mLive[1], { force: url.searchParams.has('force') })
      .then(() => { const s = live.status(mLive[1]); send(200, 'application/json', JSON.stringify(s.ttl ? cockpit.runTextFor(user, mLive[1], s) : s)); })
      .catch((e) => send(500, 'application/json', JSON.stringify({ error: String(e.message || e).slice(0, 200) })));
  }


  // «Download data (Excel)»: the datasets of the file this person may open (row-level security: their own rows only).
  function exportXlsx({ res, url, user, send }: Dict) {
    const id = String(url.searchParams.get('id') || '');
    const period = String(url.searchParams.get('period') || '');
    if (!state[id] || id.endsWith('-preview')) return send(404, 'application/json', JSON.stringify({ error: 'No such report.' }));
    if (!cockpit.canView(user, id)) return send(403, 'application/json', JSON.stringify({ error: 'No access to this report.' }));
    if (cockpit.dataOf(id) === 'none') return send(422, 'application/json', JSON.stringify({ error: 'This app has no data to export.' }));
    return fileForUser(user, id, period).then((f: any) => {
      if (!f) return send(404, 'application/json', JSON.stringify({ error: 'No file is available to you for this period.' }));
      const wb = exportx.workbookFor(f);
      if (!wb) return send(422, 'application/json', JSON.stringify({ error: 'This report was uploaded as a file and has no data to export.' }));
      const title = `${cockpit.codeOf(id) || id} ${(REPORTS.find((r: Dict) => r.id === id) || {} as Dict).title || ''} ${period || cockpit.activePeriod(id) || ''}`.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120);
      res.writeHead(200, { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-length': wb.buf.length,
        'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': `attachment; filename="report.xlsx"; filename*=UTF-8''${encodeURIComponent(title + '.xlsx')}` });
      res.end(wb.buf);
    }).catch((e: Dict) => send(422, 'application/json', JSON.stringify({ error: String(e.message || e).slice(0, 300) })));
  }

  /** The «No access» page: a button that asks the owner. Who that is stays unsaid, and so does the title of the report. */
  function noAccess(user: User, id: string) {
    const back = '<a class="btn" href="../" target="_top">Back to the list</a>', asked = cockpit.askedAccess(user, id);
    const h = '<h1>You do not have access to this report</h1>';
    if (server.isGuest(user)) return `${h}<p class="sub">Sign in, or ask the report owner for access.</p>${back}`;
    if (asked) return `${h}<p class="sub">${asked.declined ? 'Your request was declined. You can ask again after 7 days.' : `Request sent on ${esc(vnStamp(asked.at).slice(0, 10).split('-').reverse().join('/'))}. You can open the report as soon as the owner allows it.`}</p>${back}`;
    return `${h}<p class="sub">Your request goes to the report owner, with your email address.</p>
<form id="rq"><input id="rqNote" maxlength="300" placeholder="Message (optional)" aria-label="Message (optional)" style="display:block;width:100%;max-width:420px;box-sizing:border-box;padding:8px 10px;border:1px solid #c7d0df;border-radius:7px;font:inherit;font-size:14px"><button id="rqGo">Request access</button>${back.replace('class="btn"', 'class="btn" style="background:#fff;color:#16233b;border:1px solid #c7d0df"')}</form><p class="sub" id="rqMsg" role="status" style="margin-top:12px"></p>
<script>document.getElementById('rq').addEventListener('submit', function (e) {
  e.preventDefault(); var b = document.getElementById('rqGo'), m = document.getElementById('rqMsg'); b.disabled = true;
  fetch('../_access_request', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: '${id}', note: document.getElementById('rqNote').value }) })
    .then(function (r) { return r.json(); }).then(function (j) { if (j.error) throw new Error(j.error); location.reload(); })
    .catch(function (x) { m.textContent = x.message; b.disabled = false; });
});</script>`;
  }

  // /r/<id>: who may open it, which file they get (all rows, or only theirs) and how it travels (304, gzip).
  function openReport({ req, res, url, user, send }: any, m: any[]) {
    // View permission: a preview uses the original report's permissions.
    if (!cockpit.canOpen(user, m[1])) return send(403, 'text/html; charset=utf-8', page('No access', noAccess(user, m[1].replace(/-preview$/, '')), 0));
    // A link from when this report still kept that period: it now has one copy, the latest, and an address without a period.
    const asked = String(url.searchParams.get('period') || '');
    if (asked && !cockpit.isSnap(m[1]) && cockpit.activePeriod(m[1]) && [cockpit.activePeriod(m[1]), ''].includes(cockpit.resolveKey(m[1], asked))) {
      const q = new URLSearchParams(url.searchParams); q.delete('period');
      res.writeHead(302, { location: `${encodeURIComponent(m[1])}${q.size ? '?' + q : ''}`, 'cache-control': 'no-store' });
      return res.end();
    }
    // A closed page may not take the frame it stands in to another address (lib/closedframe.ts says so for the third kind of frame).
    const inFrame = () => {
      if (canSandbox(m[1]) && cockpit.netPolicy(m[1], asked)) res.setHeader('content-security-policy', `${res.getHeader('content-security-policy')}; ${closedframe.frameSrc(cockpit.hostsOf(m[1]))}`);
    };
    // Reports with the assistant open inside Dixi's page with the Ask button; the report itself is asked for again with ?ask=0.
    if (assistant.frames(user, m[1], url.searchParams)) { inFrame(); return send(200, 'text/html; charset=utf-8', assistant.framePage(m[1], url.search)); }
    // A live report (today's numbers) opens in the live frame: Dixi's own page with the status bar, the report in an
    // iframe below (?frame=1 = the iframe's own request, served as usual below). Must come BEFORE the sandbox header.
    if (!url.searchParams.has('frame') && live.wants(m[1], String(url.searchParams.get('period') || ''))) {
      inFrame();
      return send(200, 'text/html; charset=utf-8', live.framePage(m[1], { search: url.search, edit: cockpit.canEdit(user, m[1].replace(/-preview$/, '')) }));
    }
    const ownCsp = res.getHeader('content-security-policy');
    if (canSandbox(m[1])) res.setHeader('content-security-policy', `${ownCsp}; ${SANDBOX_CSP}`);
    // Direct queries (live.js): fetch today's numbers again when the copy is older than the ttl, then serve as usual.
    // ?refresh=1 skips the ttl (not more than once per 10 s); the live frame uses /_live/<id>?force=1 for its button.
    const serve = () => {
      const wantedPeriod = cockpit.resolveKey(m[1], String(url.searchParams.get('period') || '')) || String(url.searchParams.get('period') || '');
      const f = cockpit.resolvePath(m[1], wantedPeriod);
      if (!f) {
        // Two completely different situations that used to share ONE page: (a) the report is being built
        // — wait and it will come; (b) the link points to a period the app does not have — no amount of waiting helps.
        // The old page said «building · Ready» for both: self-contradictory, and it made people sit
        // waiting for something that would never come.
        const periodList = ((cockpit.listPeriods && cockpit.listPeriods(m[1])) || []).map((x: Dict) => x.date);
        if (wantedPeriod && periodList.length && periodList.indexOf(wantedPeriod) < 0) {
          return send(404, 'text/html; charset=utf-8', page('Period not found',
            `<h1>This period is not available</h1>`
            + `<p class="sub">The link points to period ${esc(wantedPeriod)}. The latest period is ${esc(periodList[0])}.</p>`
            + `<a class="btn" href="?period=${encodeURIComponent(periodList[0])}">Open period ${esc(periodList[0])}</a> `
            + `<a class="btn" href="../" target="_top">Back to the list</a>`, 0));
        }
        // The last run failed and there is no earlier version to show: say so, waiting alone does not help.
        const failed = state[m[1]];
        if (failed.phase === 'loi') {
          const retry = slotsToday(m[1]).filter((x: Dict) => x.st === 'retry' && x.next).map((x: Dict) => x.next).sort()[0];
          return send(200, 'text/html; charset=utf-8', page('Refresh failed',
            `<h1>The last refresh failed</h1><p class="sub">There is no data to show yet. ${retry ? `Dixi tries again at ${esc(vnStamp(retry).slice(11, 16))}.` : 'Ask the report owner to correct it.'}</p>`
            + (cockpit.seesReason(user, m[1]) && failed.error ? `<p class="err">${esc(String(failed.error).slice(0, 300))}</p>` : '')
            + '<a class="btn" href="../" target="_top">Back to the list</a>', 60));
        }
        // Empty `step`: do not print a middle dot in the sentence: «Ready · .» looks like an error.
        const step = String(cockpit.runTextFor(user, m[1], state[m[1]]).step || '');
        return send(200, 'text/html; charset=utf-8', page('Refreshing',
          `<h1>The report is refreshing</h1>`
          + `<p class="sub">${esc(PHASE[state[m[1]].phase])}${step ? ' · ' + esc(step) : ''}. This page reloads automatically.</p>`
          + `<a class="btn" href="../" target="_top">Back to the list</a>`, 15));
      }
      // An app, a draft and a report an AI sent may not talk to other addresses either (lib/appnet.ts). Asked here, when it is known which
      // period goes out: a live refresh above may just have made it.
      const net = canSandbox(m[1]) ? cockpit.netPolicy(m[1], wantedPeriod) : '';
      if (net) {
        res.setHeader('vary', 'accept-encoding, sec-fetch-dest');
        // «Download .html»: a file, never a page that opens.
        if (url.searchParams.has('download')) res.setHeader('content-disposition', 'attachment');
        else if (closedframe.alone(req, url)) {
          const rows = detail.has(cockpit.specOf(m[1]));
          res.setHeader('content-security-policy', `${ownCsp}; ${closedframe.policy(cockpit.hostsOf(m[1]), rows)}`);
          const r = REPORTS.find((x: Dict) => x.id === m[1]);
          return send(200, 'text/html; charset=utf-8', closedframe.page(m[1], url, String(cockpit.titleOf(m[1]) || (r && r.title) || m[1]), branding.faviconTag(), rows));
        }
        res.setHeader('content-security-policy', `${ownCsp}; ${net}; ${SANDBOX_CSP}`);
      }
      // Row-level security (rls.js, the row-level security design notes): a scoped viewer gets a file holding ONLY their rows,
      // built from the period's kept data. Never fall back to the full file: no kept data = refuse.
      // ?as=<email> (report owner / admin only) shows exactly the file that person would receive.
      const baseId = m[1].replace(/-preview$/, '');
      const asEmail = String(url.searchParams.get('as') || '').trim().toLowerCase();
      let scope = null;
      if (rls.isOn(m[1])) {
        if (asEmail) {
          if (!cockpit.canOwn(user, baseId)) return send(403, 'text/html; charset=utf-8', page('No access', '<h1>Only the report owner can view the report as another user</h1><a class="btn" href="../" target="_top">Back to the list</a>', 0));
          if (!cockpit.canView({ email: asEmail }, baseId)) return send(403, 'text/html; charset=utf-8', page('No access', `<h1>${esc(asEmail)} cannot open this report</h1><p class="sub">This user does not have view access.</p><a class="btn" href="../" target="_top">Back to the list</a>`, 0));
          scope = rls.scopeFor({ email: asEmail }, baseId);
        } else scope = rls.scopeFor(user, baseId);
      }
      const sendFile = (f: any) => {
        // «Print / Save as PDF»: the same file plus a tiny script that opens the browser's print dialog once the report
        // has finished loading its data (the builder's loading overlay is gone). Never cached, never compressed.
        if (url.searchParams.get('print') === '1') {
          const js = '<script>(function(){var n=0,t=setInterval(function(){n++;if(!document.getElementById("__pack_loading__")||n>60){clearInterval(t);setTimeout(function(){window.print()},700)}},250)})()</script>';
          const buf = Buffer.concat([brandmark.withTail(fs.readFileSync(f)), Buffer.from(js)]);
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': buf.length, 'cache-control': 'no-store' });
          return res.end(buf);
        }
        const st = fs.statSync(f);
        // Reports are 17–42 MB. They used to be served raw + no-store: every reopen downloaded
        // all those bytes again. Now: ETag by (size, modification time) so the next time returns 304, and use the
        // precompressed copy if there is one (compressed in the background after the first open, see ensureGz — never blocks someone waiting).
        const etag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}${brandmark.on() ? '-b2' : '-2'}${net ? '-n' + crypto.createHash('sha256').update(net).digest('hex').slice(0, 8) : ''}"`;   // the tail after the file, with or without the badge; and a copy kept by a browser follows what the app may reach
        const cacheHdr = 'private, max-age=0, must-revalidate', vary = net ? 'accept-encoding, sec-fetch-dest' : 'accept-encoding';
        const t0 = Date.now();
        const period = wantedPeriod;
        const gz = `${f}.gz`;
        const gzReady = fs.existsSync(gz);
        const wantGz = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
        // Every serve writes one line (a ring buffer in RAM). This is the only place that can answer
        // "is opening a big report slow because it is not compressed or because of CPU" — the build log does not touch this.
        // A live page that loads itself again because its numbers changed (live.js, &v=) is not somebody opening the report.
        const wantsFrame = url.searchParams.has('frame') && url.searchParams.has('v');
        const recordServe = (status: number, encoding: string, bytes: number, gzStarted: boolean) => {
          if (wantsFrame) return;
          const msHeader = Date.now() - t0;
          let recorded = false;
          const done = () => { if (recorded) return; recorded = true; logServe({
            luc: new Date().toISOString(), lucVN: vnStamp(Date.now()),
            id: m[1], ky: period, ai: String(user.email || ''), status, encoding, bytes,
            msHeader, msXong: Date.now() - t0, gzCoSan: gzReady, gzBatDau: !!gzStarted,
          }); };
          if (status === 304) return done();
          res.on('finish', done);        // 'finish' = the last byte has been pushed, network time included
          res.on('close', done);
      };
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { etag, 'cache-control': cacheHdr });
        recordServe(304, wantGz ? 'gzip' : 'plain', 0, false);
        return res.end();
      }
      if (wantGz && gzReady) {
        const gst = fs.statSync(gz);
        if (brandmark.gzOk(gz, st)) {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip', 'content-length': gst.size, etag, 'cache-control': cacheHdr, vary });
          recordServe(200, 'gzip', gst.size, false);
          return fs.createReadStream(gz).pipe(res);
        }
      }
      const startedGzip = wantGz && !gzReady;
      if (wantGz) ensureGz(f, gz);
      const size = st.size + brandmark.tail().length;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': size, etag, 'cache-control': cacheHdr, vary });
      recordServe(200, 'plain', size, startedGzip);
      return brandmark.pipeTo(f, res);
      };
      if (!scope) return sendFile(f);
      const periodKey = wantedPeriod || cockpit.activePeriod(m[1]) || '';
      return rls.view(m[1], periodKey, scope).then((fv: any) => {
        if (!fv) {
          return send(403, 'text/html; charset=utf-8', page('Not available for your data scope',
            '<h1>This period is not available for your data scope</h1>'
            + '<p class="sub">The period was created without row-level security or uploaded as a file. Ask the report owner to review the Sharing tab of this report.</p>'
            + '<a class="btn" href="../" target="_top">Back to the list</a>', 0));
        }
        return sendFile(fv);
      }).catch((e: Dict) => {
        if (e.code === 503) return send(503, 'text/html; charset=utf-8', page('Dixi is busy', '<h1>Dixi is busy right now</h1><p class="sub">Too many reports and queries are open at the same time. Try again in a minute.</p>', 0));
        console.log(`[rls] ${m[1]} ${periodKey}: could not build the filtered view: ${e.message}`);
        note(m[1], `row-level security: could not build a filtered view: ${String(e.message).slice(0, 300)}`);
        send(500, 'text/html; charset=utf-8', page('Could not prepare the report',
          '<h1>Could not prepare the report for your data scope</h1><p class="sub">The reason is recorded in the report log, available to the report owner.</p>', 0));
      });
    };
    if (live.wants(m[1], String(url.searchParams.get('period') || ''))) {
      // serve runs inside a promise now: an exception there must not become an unhandled rejection (it ends the process).
      return live.ensureFresh(m[1], { force: url.searchParams.has('refresh') }).then(serve).catch((e) => {
        console.log(`[live] ${m[1]}: serving failed after refresh: ${e.message}`);
        if (!res.headersSent) send(500, 'text/html; charset=utf-8', page('Could not open the report', '<h1>Could not open the report</h1><p class="sub">Try again in a few minutes.</p>', 0));
      });
    }
    return serve();
  }

  return { liveStatus, exportXlsx, openReport };
};
