// cockpit-api/periods.ts — the data of a report: refresh, schedule, upload, lock, delete and restore periods.
// /_snapshot · /_refresh_plan · /_rebuild · /_stop · /_backfill · /_schedule · /_upload_period · /_period_activate · /_period_lock · /_period_delete · /_period_restore · /_runlog

import type { Dict } from '../types/core.js';
import zlib = require('node:zlib');
import crypto = require('node:crypto');
import fs = require('node:fs');
import path = require('node:path');
import datamodel = require('../reports/datamodel.js');
import PERIOD = require('../reports/period.js');
import { readBody, failed } from '../lib/http-util.js';
import { books, ctx, DATE_RE, VER_RE, readJson, writeJson } from '../cockpit-core/books.js';
import { saveModel } from '../cockpit-core/records.js';
import { canEdit, canOwn } from '../cockpit-core/access.js';
import { baseIdOf } from '../cockpit-core/labels.js';
import { CHUNK_MAX, UPLOAD_MAX, UPLOAD_MAX_RAW, uploadsDir } from '../cockpit-core/packages.js';
import {
  periodPath, periodMeta, periodCache, listPeriods, activePeriod, savePeriod, removePeriod, restoreOldBuild, lockOf, specOf, refreshPlan, hasPeriod, isSnap, setSnap,
} from '../cockpit-core/periods.js';
import { TIME_RE, MAX_DATES, exactDates, setSchedule } from '../cockpit-core/schedule.js';

export = () => {
  return ({ req, res, url, user, json, p }: Dict) => {
    // Keep the periods of this report, or only its latest data.
    if (req.method === 'POST' && p === '/_snapshot') {
      readBody(req).then((b) => {
        const id = String((b && b.id) || '');
        if (!ctx.state[id] || /-preview$/.test(id)) return json(404, { error: 'No such report.' });
        if (!canOwn(user, id)) return json(403, { error: 'Only the report owner can do this.' });
        if (typeof b.on !== 'boolean') return json(422, { error: '"on" must be true or false.' });
        // A past date finishing after the switch would become «the latest data».
        if (!b.on && ((ctx.backfill.info(id) || {} as Dict).running || ctx.runsNow().some((j: Dict) => j.id === id))) return json(409, { error: 'A refresh is in progress. Wait until it finishes, or stop it, then turn snapshots off.' });
        if (b.on !== isSnap(id)) {
          setSnap(id, b.on, user.email);
          ctx.note(id, `${user.email} turned snapshots ${b.on ? 'on: a version is kept for each period' : 'off: only the latest data is kept from now on'}`);
        }
        json(200, { ok: true, on: isSnap(id), message: b.on ? 'Snapshots on. Each period is retained as its own version.' : 'Snapshots off. Only the latest data is kept from the next refresh.' });
      }).catch((e) => json(500, { error: String(e.message || e) }));
      return true;
    }

    if (req.method === 'GET' && p === '/_refresh_plan') {
      const id = String(url.searchParams.get('id') || ''), d = String(url.searchParams.get('date') || '');
      if (!ctx.state[id]) { json(404, { error: 'No such report.' }); return true; }
      if (!canEdit(user, baseIdOf(id))) { json(403, { error: 'You need edit access on this report.' }); return true; }
      if (d && !DATE_RE.test(d)) { json(422, { error: 'Data period must be YYYY-MM-DD.' }); return true; }
      json(200, refreshPlan(user, id, d));
      return true;
    }

    if (req.method === 'POST' && p === '/_rebuild') {
      const id = String(url.searchParams.get('id') || '');
      readBody(req).then((b0) => {
        const b = b0 || {};
        if (!ctx.state[id]) return json(404, { error: 'No such report.' });
        if (!canEdit(user, baseIdOf(id))) return json(403, { error: 'You need edit access on this report.' });
        if (b.run_date && !DATE_RE.test(String(b.run_date))) return json(422, { error: 'Data period must be YYYY-MM-DD.' });
        const plan = refreshPlan(user, id, String(b.run_date || '')), rd = plan.period;
        if (!plan.allowed) return json(/owner/.test(plan.why) ? 403 : 422, { error: plan.why });
        if (isSnap(id) && hasPeriod(id, rd) && !b.overwrite) return json(409, { error: `Period ${rd} already exists. Select "Overwrite" to refresh it again.` });
        const ok = ctx.enqueue(id, { runDate: rd, by: user.email, giu: plan.applies && plan.past && plan.replaces ? { by: user.email, reason: String(b.reason || '') } : null });
        ctx.note(id, `${user.email} requested a build of period ${rd}${b.overwrite ? ' (overwrite)' : ''}${b.reason ? ` — reason: ${String(b.reason).slice(0, 200)}` : ''}`);
        json(200, { ok: true, message: ok ? `Refresh queued for period ${rd}.`
          : `Period ${rd} is already refreshing. You can refresh another period at the same time.` });
      }).catch(failed(json));
      return true;
    }

    // Stop a running build. The PERIOD is required: two periods of the same report can run in parallel,
    // without saying which period we cannot tell which process to kill. In the queue it just gets removed.
    if (req.method === 'POST' && p === '/_stop') {
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || ''); const period = String(b.ky || '');
        if (!ctx.state[id]) return json(404, { error: 'No such report.' });
        if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
        if (!period) return json(400, { error: 'Missing the period to stop.' });
        const result = ctx.stopBuild(id, period);
        if (result === 'khong-thay') return json(409, { error: `Period ${period} is not running. The run may already be complete.` });
        ctx.note(id, `${user.email} stopped period ${period} (${result})`);
        json(200, { ok: true, ket: result, ky: period });
      }).catch(failed(json));
      return true;
    }

    // Many past dates with one request (backfill.js). GET = what would run; POST = start, or { stop: true }.
    if (p === '/_backfill') {
      const act = (b: Dict) => {
        const id = String(b.id || '');
        if (!ctx.state[id]) return json(404, { error: 'No such report.' });
        if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
        if (req.method === 'GET') return json(200, ctx.backfill.plan(user, id, b.from, b.to, b.replace === '1'));
        if (b.stop) return ctx.backfill.stop(id, user.email) ? json(200, { ok: true, message: 'Stopped. The refresh in progress will be completed.' }) : json(409, { error: 'No refresh is running.' });
        const k = ctx.backfill.start(user, id, b.from, b.to, !!b.replace, b.reason);
        return k.allowed ? json(200, { ok: true, count: k.dates.length, message: `Refreshing ${k.dates.length} past dates, newest first.` }) : json(/owner/.test(k.why) ? 403 : 422, { error: k.why });
      };
      if (req.method === 'GET') { act(Object.fromEntries(url.searchParams)); return true; }
      if (req.method === 'POST') { readBody(req).then((b) => act(b || {})).catch((e) => json(500, { error: String(e.message || e) })); return true; }
    }

    if (req.method === 'POST' && p === '/_schedule') {
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || '');
        if (!ctx.state[id]) return json(404, { error: 'No such report.' });
        if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
        // A bad time must return 422; do not let setSchedule silently keep the old time — the user clicks Save,
        // sees "saved", and the time did not change with no way to tell.
        if (b.time && !TIME_RE.test(String(b.time))) return json(422, { error: 'Time must be HH:MM, for example 09:30.' });
        const badTimes = ['daily', 'weekly', 'monthly', 'dates']
          .find((k) => b[k] && ((b[k].time && !TIME_RE.test(String(b[k].time))) || (Array.isArray(b[k].times) && b[k].times.some((x: any) => !TIME_RE.test(String(x))))));
        const moreThanOne = ['daily', 'weekly', 'monthly', 'dates'].find((k) => b[k] && Array.isArray(b[k].times) && b[k].times.length > PERIOD.MAX_TIMES);
        if (moreThanOne) return json(422, { error: `At most ${PERIOD.MAX_TIMES} runs a day.` });
        if (badTimes) return json(422, { error: `The ${badTimes} run time must be HH:MM, for example 09:30.` });
        if (b.dates && b.dates.list !== undefined) {
          const raw = Array.isArray(b.dates.list) ? b.dates.list : [b.dates.list];
          const bad = raw.filter((x: any) => !exactDates([x]).length);
          if (bad.length) return json(422, { error: `Not a valid date: ${String(bad[0]).slice(0, 20)}. Use YYYY-MM-DD.` });
          if (raw.length > MAX_DATES) return json(422, { error: `At most ${MAX_DATES} specific dates.` });
        }
        const next = setSchedule(id, b);
        const WEEKDAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
        const parts: any[] = [];
        if (next.daily.enabled) parts.push(`daily ${next.daily.times.join(', ')}`);
        if (next.weekly.enabled) parts.push(`weekly ${next.weekly.dows.map((n: number) => WEEKDAY_NAMES[n]).join(',')} ${next.weekly.times.join(', ')}`);
        if (next.monthly.enabled) parts.push(`monthly on day ${next.monthly.doms.join(',')} ${next.monthly.times.join(', ')}`);
        if (next.dates.enabled) parts.push(`on dates ${next.dates.list.join(',')} ${next.dates.times.join(', ')}`);
        ctx.note(id, `${user.email} changed the schedule: ${parts.length ? parts.join(' + ') : 'paused'}${next.keep === 'run' ? ', every run kept' : ''}`);
        json(200, Object.assign({ ok: true }, next, { ephemeral: books.EPHEMERAL }));
      }).catch(failed(json));
      return true;
    }

    // Upload a READY-MADE build (not via Databricks).
    // Why chunks: the pod ingress caps the request body at 1 MB (see the note at /_preview
    // in server-routes/preview.js). A 5.4 MB package compresses to ~1.2 MB — still over. So the client gzips
    // and cuts ~800 KB chunks, the app joins them, decompresses, and HASHES SHA-256 against the hash
    // the client sent. Any mismatch drops everything: an HTML missing a middle chunk still opens but its
    // figures are truncated — a failure nobody notices, more dangerous than an outright failure.
    if (req.method === 'POST' && p === '/_upload_period') {
      if (!canEdit(user, String(url.searchParams.get('id') || ''))) { json(403, { error: 'You need edit access on this report.' }); return true; }
      const id = String(url.searchParams.get('id') || '');
      const snap = isSnap(id), period = String(url.searchParams.get('period') || '') || (snap ? '' : ctx.vnDate());
      const seq = Number(url.searchParams.get('seq'));
      const total = Number(url.searchParams.get('total'));
      const sha = String(url.searchParams.get('sha256') || '').toLowerCase();
      if (!ctx.state[id]) { json(404, { error: 'No report with that code.' }); return true; }
      if (!(snap ? VER_RE : DATE_RE).test(period)) { json(422, { error: snap ? 'Period must be YYYY-MM-DD, or YYYY-MM-DDTHHMM for a version of one hour.' : 'Period must be YYYY-MM-DD.' }); return true; }
      // Overwriting a period being served has consequences: people viewing that period will see different
      // content. Still allowed, but it must be said — and blocked at the FIRST chunk, before receiving
      // any byte, so no half-written file is left on disk.
      if (seq === 1 && lockOf(id, period)) { json(409, { error: `Period ${period} is locked. Unlock it first to replace it.` }); return true; }
      if (snap && seq === 1 && hasPeriod(id, period) && url.searchParams.get('overwrite') !== '1') {
        json(409, { error: `Period ${period} already exists. Select "Overwrite existing period" or a different period.`, daCo: true });
        return true;
      }
      if (!(seq >= 1) || !(total >= 1) || seq > total || total > 400) { json(422, { error: 'Invalid seq/total.' }); return true; }

      const partFile = path.join(uploadsDir(), `${id}__${period}.part`);
      fs.mkdirSync(uploadsDir(), { recursive: true });
      if (seq === 1) fs.rmSync(partFile, { force: true });
      else if (!fs.existsSync(partFile)) { json(409, { error: 'Upload incomplete. Start again.' }); return true; }

      const chunks: any = []; let n = 0; let tooBig = false;
      req.on('data', (c: any) => { n += c.length; if (n > CHUNK_MAX) { tooBig = true; req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        if (tooBig) return json(413, { error: `Upload chunk exceeds ${Math.round(CHUNK_MAX / 1024)} KB.` });
        try {
          fs.appendFileSync(partFile, Buffer.concat(chunks));
          if (fs.statSync(partFile).size > UPLOAD_MAX) { fs.rmSync(partFile, { force: true }); return json(413, { error: 'File is too large.' }); }
        } catch (e) { return json(500, { error: `Write failed: ${e.message}` }); }

        if (seq < total) return json(200, { ok: true, seq, total });

        // Last chunk: decompress → hash → compare → accept.
        let html;
        try { html = zlib.gunzipSync(fs.readFileSync(partFile), { maxOutputLength: UPLOAD_MAX_RAW }); }
        catch (e) { fs.rmSync(partFile, { force: true }); return json(422, { error: `Unzip failed: ${e.message}` }); }
        const digest = crypto.createHash('sha256').update(html).digest('hex');
        if (sha && digest !== sha) {
          fs.rmSync(partFile, { force: true });
          return json(422, { error: `The file was corrupted during upload and was discarded. Upload it again. (server: ${digest.slice(0, 12)}…, local: ${sha.slice(0, 12)}…)` });
        }
        const tmp = `${partFile}.html`;
        try {
          fs.writeFileSync(tmp, html);
          savePeriod(id, period, tmp, `${user.email} uploaded`);   // into the period store + prune old periods + make active if it is the latest
          fs.rmSync(partFile, { force: true });
        } catch (e) { return json(500, { error: `Could not save the file: ${e.message}` }); }

        // The hash the app just computed to check the file — keep it in the period's birth record too, so it can
        // later be matched against the file on the uploader's machine. Computing and discarding it means that next time,
        // to know «is the running file the one I sent», the whole build must be downloaded and re-hashed.
        try {
          const mp = periodMeta(id, period);
          const mm = readJson(mp, null) || {};
          mm.sha256 = digest;
          writeJson(mp, mm, false);
        } catch (e) { ctx.note(id, `could not record the hash of period ${period}: ${e.message}`); }
        const st = ctx.state[id];
        Object.assign(st, {
          phase: 'san-sang', builtAt: Date.now(), builtFor: period, bytes: html.length,
          error: '', step: '', buildSec: 0, dataMb: 0, builtPeakMb: 0,
        });
        ctx.note(id, `${user.email} uploaded a build for period ${period} — ${Math.round(html.length / 1048576 * 10) / 10} MB, hash matched`);
        // Manually uploaded report: STATIC scan to learn what data the file holds. Runs not a single line
        // of the file's code (no eval, no iframe) — only reads text and balances brackets.
        try {
          if (html.length <= 48 * 1024 * 1024) {
            const t0m = Date.now();
            const m = datamodel.scanHtml(html.toString('utf8'));
            if (m) {
              m.tep[0].tep = `${id}-${period}.html`;
              m.tep[0].bytes = html.length;
              m.tep[0].mb = Math.round(html.length / 1048576 * 10) / 10;
              saveModel(id, period, m);
              ctx.note(id, `data model scan of uploaded file: ${(m.khoi || []).length} data blocks, ${Date.now() - t0m} ms`);
            }
          } else {
            ctx.note(id, `data model not scanned: file is ${Math.round(html.length / 1048576)} MB, over the 48 MB limit`);
          }
        } catch (e) { ctx.note(id, `could not scan the data model of the uploaded file: ${e.message}`); }
        if (ctx.store && ctx.store.putPeriod) ctx.store.putPeriod(id, period, periodPath(id, period));
        json(200, {
          ok: true, period, bytes: html.length, sha256: digest,
          active: activePeriod(id),
          message: `Period ${period} received (${Math.round(html.length / 1048576 * 10) / 10} MB).`,
        });
      });
      return true;
    }

    if (req.method === 'POST' && p === '/_period_activate') {
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || ''); const d = String(b.period || '');
        if (!ctx.state[id] || !hasPeriod(id, d)) return json(404, { error: 'No such period.' });
        if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
        if (!isSnap(id)) return json(409, { error: 'This report shows its latest data. Turn on Snapshots to publish another period.' });
        ctx.state[id].activePeriod = d;
        ctx.note(id, `${user.email} made period ${d} the published version`);
        json(200, { ok: true, active: d });
      }).catch(failed(json));
      return true;
    }

    // Lock a version as final (the month that was reported), or open it again.
    if (req.method === 'POST' && p === '/_period_lock') {
      readBody(req).then((b) => {
        const id = String((b && b.id) || ''), d = String((b && b.period) || '');
        if (!ctx.state[id] || !hasPeriod(id, d)) return json(404, { error: 'No such period.' });
        if (!canOwn(user, id)) return json(403, { error: 'Only the report owner can do this.' });
        const m = readJson(periodMeta(id, d), null) || { builtAt: fs.statSync(periodPath(id, d)).mtimeMs };
        if (b.lock) m.lock = { by: user.email, at: Date.now(), note: String(b.note || '').slice(0, 120) }; else delete m.lock;
        writeJson(periodMeta(id, d), m, false);
        periodCache.delete(id);
        ctx.note(id, `${user.email} ${b.lock ? 'locked' : 'unlocked'} period ${d}${b.lock && m.lock.note ? ` — ${m.lock.note}` : ''}`);
        json(200, { ok: true, message: b.lock ? 'Period locked. This version cannot be replaced or removed until it is unlocked.' : 'Period unlocked.' });
      }).catch((e) => json(500, { error: String(e.message || e) }));
      return true;
    }

    if (req.method === 'POST' && p === '/_period_delete') {
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || ''); const d = String(b.period || '');
        if (!ctx.state[id]) return json(404, { error: 'No such report.' });
        if (!canOwn(user, id)) return json(403, { error: 'Only the report owner can do this.' });
        if (!hasPeriod(id, d)) return json(404, { error: 'No such period.' });
        if (lockOf(id, d)) return json(409, { error: 'This period is locked. Unlock it first.' });
        if (listPeriods(id).length <= 1) return json(409, { error: 'This is the only period. Refresh another period first.' });
        removePeriod(id, d);
        if (ctx.state[id].activePeriod === d) ctx.state[id].activePeriod = activePeriod(id);
        ctx.note(id, `${user.email} deleted data period ${d}`);
        json(200, { ok: true, deleted: d, active: activePeriod(id) });
      }).catch(failed(json));
      return true;
    }

    // Put back a version of a past date that a refresh replaced (kept KEEP_OLD_DAYS days).
    if (req.method === 'POST' && p === '/_period_restore') {
      readBody(req).then((b) => {
        const id = String((b && b.id) || ''), name = String((b && b.name) || '');
        if (!ctx.state[id]) return json(404, { error: 'No such report.' });
        if (!canOwn(user, id)) return json(403, { error: 'Only the report owner can do this.' });
        const err = restoreOldBuild(id, name, user.email);
        if (err) return json(/locked/.test(err) ? 409 : 404, { error: err });
        json(200, { ok: true, message: 'Version restored. The replaced version is retained for 30 days.' });
      }).catch((e) => json(500, { error: String(e.message || e) }));
      return true;
    }

    // The numbers of every run (runlog.js): totals over all rows, so never for somebody limited to some of them.
    if (req.method === 'GET' && p === '/_runlog') {
      const id = String(url.searchParams.get('id') || '');
      if (!ctx.state[id]) { json(404, { error: 'No such report.' }); return true; }
      if (!canEdit(user, id) || (ctx.rls && ctx.rls.isOn(id) && ctx.rls.scopeFor(user, id))) { json(403, { error: 'You need edit access on this report and access to all of its rows.' }); return true; }
      const defs = ((specOf(id) || {} as Dict).log) || [];
      if (url.searchParams.get('csv')) {
        res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${id}-runs.csv"`, 'cache-control': 'no-store' });
        res.end(ctx.runlog.csv(id, defs)); return true;
      }
      json(200, { names: Object.fromEntries(defs.map((d: Dict) => [d.id, d.name || d.id])), rows: ctx.runlog.read(id).slice(-400).reverse().sort((a: Dict, b: Dict) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0)) });   // newest period first; of one period, the newest reading first
      return true;
    }

    return false;
  };
};
