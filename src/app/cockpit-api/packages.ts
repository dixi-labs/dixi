// cockpit-api/packages.ts — the code of a report: upload a package, preview, publish, versions.
// /_publish_plan · /_upload_pkg · /_pkg_activate · /_pkg_approve · /_pkg_request_changes · /_approvals · /_pkg_files · /_version_plan · /_version_note · /_version_delete · /_version_activate · /_version_draft

import type { Dict, User } from '../types/core.js';
import zlib = require('node:zlib');
import crypto = require('node:crypto');
import fs = require('node:fs');
import path = require('node:path');
import PERIOD = require('../reports/period.js');
import { mail, readBody, failed } from '../lib/http-util.js';
import { books, ctx, readJson } from '../cockpit-core/books.js';
import { dropFromExternalBook, addToReportsBook, setPending } from '../cockpit-core/library.js';
import { saveModel, modelOf } from '../cockpit-core/records.js';
import { canEdit, canOwn, seesReason, setOwnerIfNone } from '../cockpit-core/access.js';
import {
  CHUNK_MAX, UPLOAD_MAX_RAW, uploadsDir, EDITOR_PKG, pkgDirFor, restorePkg, receivePackage, setNote, versionList, pkgDirWith,
  deleteVersion, publishedState, draftFromVersion,
} from '../cockpit-core/packages.js';
import {
  periodPath, periodMeta, listPeriods, activePeriod, savePeriod, periodInfo, lockOf, specOf, hasPeriod, isSnap,
} from '../cockpit-core/periods.js';
import { setSchedule, TIME_RE } from '../cockpit-core/schedule.js';
import { publishVersion } from '../cockpit-core/items.js';
import { noQueries } from '../reports/appspec.js';
import { refusal } from '../cockpit-core/limits.js';
import approvals = require('../cockpit-core/approvals.js');
import { codeInUse, codeOf } from '../cockpit-core/labels.js';

export = () => {
  /** Read a whole package folder into [{path, content}] — relative paths, / separators as in a zip. */
  function readTree(root: string) {
    const out: any[] = [];
    const walk = (folder: any, prefix: string) => {
      for (const name of fs.readdirSync(folder)) {
        const day = path.join(folder, name);
        const st = fs.statSync(day);
        if (st.isDirectory()) walk(day, `${prefix}${name}/`);
        else if (st.size <= 8 * 1024 * 1024) out.push({ path: `${prefix}${name}`, content: fs.readFileSync(day, 'utf8') });
      }
    };
    walk(root, '');
    return out;
  }

  /** What the person who publishes has to agree with: the rule in words, with today's dates as the example. */
  function publishPlan(id: string) {
    const pending = books.pendingPkg[id], pid = `${id}-preview`, spec = pending && (specOf(pid) || null);
    if (!pending) return { applies: false };
    const owner = !ctx.state[id] ? mail(pending.owner || (pending.meta || {} as Dict).by) : '';            // of a new report: whoever sent it
    // A report that starts refreshing with this publish (new, uploaded by hand until now, or an app that had no queries): when, unless the person says otherwise.
    const isNew = !ctx.state[id], first = isNew || books.external.some((e: Dict) => e.id === id) || noQueries(specOf(id)), wish = (spec && spec.suggest) || {};
    const starts = first && !noQueries(spec) ? { on: wish.on === 'monthly' ? 'monthly' : 'daily', times: (wish.times || []).length ? wish.times : [ctx.REBUILD_AT], keep: wish.keep || '' } : null;
    if (!PERIOD.applies(spec)) return { applies: false, isNew, starts, owner };
    const current = ctx.state[id] ? specOf(id) : null, i = periodInfo(pid, activePeriod(pid));
    const declaredNow = PERIOD.declared(spec), changed = declaredNow && JSON.stringify([spec.period, spec.queries.map((q: Dict) => [q.label, q.window])])
      !== JSON.stringify([current && current.period, ((current && current.queries) || []).map((q: Dict) => [q.label, q.window])]);
    let html = '';
    try { html = spec.builder ? fs.readFileSync(path.join(pkgDirFor(id, pending.v), spec.builder), 'utf8') : ''; } catch { /* the default page */ }
    const tips = PERIOD.advice(spec, html), w = tips.map((x) => x.say), m = i && i.main;
    if (m && i.dataUntil && m.to && i.dataUntil.slice(0, 10) > m.to.slice(0, 10)) w.push(`The preview contains dates after the expected range (up to ${i.dataUntil}).`);
    // Dates found before the range (or the stretch it is compared with) mean the SQL does not read what the package says.
    if (i && declaredNow) spec.queries.forEach((q: Dict) => {
      const x = (i.queries || {} as Dict)[q.label], k = x && x.dataFrom && PERIOD.range(spec, q, i.key, Date.parse(i.readAt)), freq = k && (k.prevFrom === null ? k.from : Math.min(k.prevFrom, k.from));
      const t = freq && PERIOD.parse(x.dataFrom);
      if (t && t.t < freq) w.push(`Query "${q.label}" returned dates from ${x.dataFrom}, earlier than its declared range.`);
    });
    if (i && PERIOD.behind(i)! > 2) w.push(`The latest date in the source is ${i.dataUntil}.`);
    return { applies: true, declared: declaredNow, isNew, starts, owner, fixes: tips.map((x) => x.fix), needConfirm: !!changed, summary: PERIOD.summary(spec, 0, i), preview: i ? i.text : '', warnings: w };
  }

  /** Version `v` of a report compared with row-level security as it works today → { text, off, … } when it opens rows, else null. */
  async function opensData(id: string, v: string) {
    if (!ctx.rls || !v) return null;
    let dir = '';
    if (v === 'src') { const r = ctx.findReport(id); dir = r && r.dir ? (path.isAbsolute(r.dir) ? r.dir : path.join(ctx.ROOT, r.dir)) : ''; }
    else {
      const it = ((books.versions[id] || {} as Dict).items || []).find((x: Dict) => x.v === v);
      dir = pkgDirWith(id, v, it) || ((await restorePkg(id, v)) ? pkgDirFor(id, v) : '');
    }
    if (!dir) return null;                             // nothing to publish from: the caller refuses it by itself
    const w = ctx.rls.weakens(id, dir);
    return w && Object.assign(w, { text: ctx.rls.weakensText(w) });
  }

  /** An answer already sent (true) unless an owner has said yes to opening the rows. */
  function refuseOpenData(w: Dict, b: Dict, user: User, id: string, json: any) {
    if (!w) return false;
    if (!canOwn(user, id)) { json(403, { error: `${w.text} Only the report owner can allow this.`, rls: w }); return true; }
    if (b.rlsOk !== true) { json(409, { error: `${w.text} Confirm to continue.`, rls: w }); return true; }
    return false;
  }

  /** The draft the person looked at is still the one that waits, and its preview is complete. → an answer already sent (true) or not. */
  function refuseStale(id: string, b: any, json: any) {
    if (!books.pendingPkg[id]) { json(404, { error: 'No package is pending publication.' }); return true; }
    const other = ctx.review.moved(id, b);
    if (other) { json(409, { error: other, moved: true }); return true; }
    return false;
  }

  return ({ req, url, user, admin, json, p }: Dict) => {
    // Settings → Approvals: do changes that can alter numbers need a second person?
    if (p === '/_approvals' && (req.method === 'GET' || req.method === 'POST')) {
      if (!admin) { json(403, { error: 'Only admins can change how drafts are approved.' }); return true; }
      const answer = () => json(200, Object.assign(approvals.setting(), { alone: approvals.withoutSecond().map((id: string) => ({ id, code: codeOf(id), title: (ctx.findReport(id) || {} as Dict).title || id })) }));
      if (req.method === 'GET') { answer(); return true; }
      readBody(req).then((b) => {
        if (!b || typeof b.on !== 'boolean') return json(400, { error: 'Invalid body.' });
        approvals.setOn(b.on, user.email);
        console.log(`[cockpit] ${user.email} turned approvals ${b.on ? 'on' : 'off'}`);
        answer();
      }).catch((e) => json(500, { error: String((e && e.message) || e) }));
      return true;
    }
    // The second person: «approve» or «request changes». Neither publishes.
    if (req.method === 'POST' && (p === '/_pkg_approve' || p === '/_pkg_request_changes')) {
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || '').toLowerCase();
        if (!canOwn(user, id)) return json(403, { error: 'Only the report owner or an admin can approve a draft.' });
        if (!approvals.isOn()) return json(409, { error: 'Approvals are turned off in Settings.' });
        if (refuseStale(id, b, json)) return;
        if (!approvals.mayApprove(user, id)) return json(403, { error: 'Someone other than the person who sent this draft must approve it.' });
        if (p === '/_pkg_request_changes') {
          const reason = String(b.reason || '').trim();
          if (reason.length < 5) return json(422, { error: 'Say what should change (at least 5 characters).' });
          const no = approvals.requestChanges(id, user, reason);
          return no ? json(422, { error: no }) : json(200, { ok: true, message: 'Changes requested. The draft cannot be published until a new version is sent.' });
        }
        const s = ctx.state[`${id}-preview`] || {};
        if (s.phase !== 'san-sang' || s.error) return json(409, { error: 'The preview is not ready. Approve it when the run is complete.' });
        const no = approvals.approve(id, user, (({ base: _, ...x }) => x)(ctx.review.record(id) || {}));
        return no ? json(422, { error: no }) : json(200, { ok: true, message: 'Approved. It can be published now.' });
      }).catch((e) => json(500, { error: String((e && e.message) || e) }));
      return true;
    }

    if (req.method === 'GET' && p === '/_publish_plan') {
      const id = String(url.searchParams.get('id') || '').toLowerCase();
      if (!admin && !(EDITOR_PKG && canEdit(user, id))) { json(403, { error: 'Only admins can publish report packages.' }); return true; }
      const moving = ctx.compare && ctx.compare.gate(id);
      opensData(id, (books.pendingPkg[id] || {} as Dict).v).then((w) => json(200, Object.assign(publishPlan(id), w ? { rls: w, mayOpen: canOwn(user, id) } : {}, moving ? { compare: moving } : {})))
        .catch((e) => json(500, { error: e.message }));
      return true;
    }

    // Upload a CODE PACKAGE so the app builds the report itself.
    // Previously, adding a report the app builds itself meant pushing the package via the API. Now you pick
    // the package FOLDER straight in the browser. The package goes through the same fence as /_preview
    // (checkPackage) and always builds a PREVIEW first — an unknown package never runs straight
    // into the version everyone is viewing.
    if (req.method === 'POST' && p === '/_upload_pkg') {
      // A package = CODE that runs on the server (.mjs, builder), so by default only admins upload it. To let
      // people with edit access upload packages set DIXI_EDITOR_PACKAGES=1 — editors then equal admins.
      if (!admin && !(EDITOR_PKG && canEdit(user, String(url.searchParams.get('id') || '')))) { json(403, { error: 'Only admins can upload report packages.' }); return true; }
      const id = String(url.searchParams.get('id') || '').toLowerCase();
      const seq = Number(url.searchParams.get('seq'));
      const total = Number(url.searchParams.get('total'));
      const sha = String(url.searchParams.get('sha256') || '').toLowerCase();
      if (!/^[a-z0-9][a-z0-9-]{0,38}$/.test(id)) { json(422, { error: 'Report code: lowercase letters, digits and hyphens only.' }); return true; }
      const codeOwner = codeInUse(id);
      if (codeOwner && !ctx.state[id]) { json(409, { error: `Code ${id.toUpperCase()} is already used by report ${codeOwner}.` }); return true; }
      if (!(seq >= 1) || !(total >= 1) || seq > total || total > 400) { json(422, { error: 'Invalid seq/total.' }); return true; }

      const partFile = path.join(uploadsDir(), `pkg__${id}.part`);
      fs.mkdirSync(uploadsDir(), { recursive: true });
      if (seq === 1) fs.rmSync(partFile, { force: true });
      else if (!fs.existsSync(partFile)) { json(409, { error: 'Upload incomplete. Start again.' }); return true; }

      const chunks: any = []; let n = 0; let tooBig = false;
      req.on('data', (c: any) => { n += c.length; if (n > CHUNK_MAX) { tooBig = true; req.destroy(); } else chunks.push(c); });
      req.on('end', async () => {
        if (tooBig) return json(413, { error: `Upload chunk exceeds ${Math.round(CHUNK_MAX / 1024)} KB.` });
        try { fs.appendFileSync(partFile, Buffer.concat(chunks)); }
        catch (e) { return json(500, { error: `Write failed: ${e.message}` }); }
        if (seq < total) return json(200, { ok: true, seq, total });

        let pkg;
        try {
          const raw = zlib.gunzipSync(fs.readFileSync(partFile), { maxOutputLength: UPLOAD_MAX_RAW });
          const digest = crypto.createHash('sha256').update(raw).digest('hex');
          if (sha && digest !== sha) { fs.rmSync(partFile, { force: true }); return json(422, { error: 'The package was corrupted during upload. Upload it again.' }); }
          pkg = JSON.parse(raw.toString('utf8'));
        } catch (e) {
          fs.rmSync(partFile, { force: true });
          return json(422, { error: `Could not read package: ${e.message}` });
        }
        fs.rmSync(partFile, { force: true });

        const files = Array.isArray(pkg.files) ? pkg.files : null;
        if (!files) return json(422, { error: 'Package has no file list.' });
        // Blocked on the SERVER, not just on the button: a greyed-out button only stops regular users, while
        // this route can be called directly. Without a description the package is not recorded and nothing is built.
        const noteText = String(pkg.note || '').trim();
        if (noteText.length < 5) return json(422, { error: 'Describe what changed (at least 5 characters).' });
        const result = receivePackage(id, files, { by: user.email, title: pkg.title, note: noteText, heapMb: pkg.heapMb });
        if (result.error) return json(422, { error: result.error });
        json(200, Object.assign({ ok: true }, result, {
          message: `Package received (${result.files} files). Review the preview when it is complete, then click Publish.`,
        }));
      });
      return true;
    }

    // Activate the package just previewed as the LIVE report.
    if (req.method === 'POST' && p === '/_pkg_activate') {
      readBody(req).then(async (b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || '').toLowerCase();
        if (!admin && !(EDITOR_PKG && canEdit(user, id))) return json(403, { error: 'Only admins can publish report packages.' });
        if (refuseStale(id, b, json)) return;
        const seenV = books.pendingPkg[id].v, blocked = approvals.gate(id, user, ctx.review.level(id));
        if (blocked) return json(blocked.status, blocked);
        const opensMore = books.pendingPkg[id] ? await opensData(id, books.pendingPkg[id].v) : null;
        if (refuseOpenData(opensMore, b, user, id, json)) return;
        // A join whose key repeats on both sides counts rows more than once (sources.js): someone has to say it is intended.
        if (books.pendingPkg[id] && ctx.sources) {
          const colsB = await ctx.sources.preparePublish(id), joins = b.joinsOk === true ? [] : colsB.joins;
          // New columns that look like personal data: everybody who opens the report can read them, also in a downloaded file.
          if (colsB.personal.length && b.personalOk !== true) return json(409, { error: `${colsB.personal.join(', ')} may contain personal data. Confirm that everyone who opens this report may see it.`, personal: colsB.personal });
          // A number that carries a certified name but is calculated another way (metrics.js).
          const mismatches = colsB.metrics.filter((x: Dict) => x.block), reason = String(b.metricsReason || '').trim();
          if (mismatches.length && !(admin && reason.length >= 5)) return json(409, { error: `${mismatches[0].text} ${mismatches[0].why.join(' ')}`.trim(), metrics: mismatches });
          if (mismatches.length) { ctx.metrics.logDecision(id, user, reason, mismatches); ctx.note(id, `${user.email} published although ${mismatches.map((x: Dict) => x.name).join(', ')} differ from the catalog — ${reason.slice(0, 200)}`); }
          if (joins.length) return json(409, { error: `${joins[0].key} has duplicate values in ${joins[0].one}, so rows of ${joins[0].many} may be counted more than once. Confirm to publish.`, joins: joins });
        }
        // The questions above take time: a newer draft may have arrived, or somebody may have asked for changes.
        if (refuseStale(id, b, json)) return;
        const pending = books.pendingPkg[id];
        if (pending.v !== seenV) return json(409, { error: 'The draft changed while you were reviewing it. Open it again.', moved: true });
        const stillBlocked = approvals.gate(id, user, ctx.review.level(id));
        if (stillBlocked) return json(stillBlocked.status, stillBlocked);
        const pid = `${id}-preview`;
        if (ctx.state[pid] && ctx.state[pid].phase === 'dang-dung') {
          return json(409, { error: 'The preview is still running. Publish it when the run is complete.' });
        }
        // A failed preview would replace a working report with one that cannot refresh.
        if (ctx.state[pid] && ctx.state[pid].error) return json(409, { error: `The preview failed, so it cannot be published${seesReason(user, pid) ? ': ' + String(ctx.state[pid].error).slice(0, 300) : '.'}` });
        const dir = pkgDirFor(id, pending.v);
        if (!fs.existsSync(path.join(dir, 'spec.json'))) return json(422, { error: 'Package not found. Upload it again.' });
        // A report being moved from another tool: every number that differs is fixed, or accepted by the owner (compare.js).
        const compared = ctx.compare && ctx.compare.gate(id);
        if (compared && !compared.ok) return json(409, { error: compared.text, compare: compared });
        const comparison = compared ? ctx.compare.beforePublish(id, pending.v, user) : null;
        // First time, and whenever the rule changes: a person has to say «yes, these are the dates it should cover». An AI may
        // have written the package and Dixi cannot know whether it asked.
        const plan = publishPlan(id);
        if (plan.needConfirm && !b.periodOk) return json(409, { error: 'Review the dates this report covers, then confirm.', needPeriod: true, plan: plan });
        const found = ctx.review.record(id) || { base: '', level: 'second', reasons: [] as any[], numbers: null };
        // Approve and publish in one step: the publisher is the second person.
        if (approvals.isOn() && found.level === 'second' && !approvals.answers(id).ok) approvals.approve(id, user, { level: found.level, reasons: found.reasons, numbers: found.numbers });
        // When it refreshes from now on, as the person left it in the dialog. Only for a report that starts refreshing with this publish.
        const chosen = plan.starts && b.schedule && typeof b.schedule === 'object' ? b.schedule : null;
        if (chosen && chosen.on !== false && chosen.time && !TIME_RE.test(String(chosen.time))) return json(422, { error: 'Enter the refresh time as HH:MM.' });
        const suggested = !chosen && b.useSuggested && plan.summary && plan.summary.suggest;

        // This code is currently a Manual report → promote it in place to an app-built report.
        // Skip this step and enqueue() ignores it (there is a line blocking external reports) and
        // the report stands still forever — a silent failure; it still opens with figures so nobody notices.
        const isExternalNow = books.external.some((e: Dict) => e.id === id);
        const entry = { id, title: pending.title, version: pending.v, heapMb: pending.heapMb || 0 };
        if (isExternalNow) {
          if (!ctx.upgradeExternal(id, pending.title, dir, pending.heapMb)) return json(500, { error: 'Could not upgrade this report.' });
          // ADD first, REMOVE after. Failing halfway leaves the report in one of the two books,
          // rather than vanishing from both as on 18.11.2026.
          await addToReportsBook(entry);
          await dropFromExternalBook(id);
        } else if (pending.moi && !ctx.state[id]) {
          const packageRefusal = refusal('beforeCreateReport', { id, title: pending.title, user: user.email, source: 'package' });
          if (packageRefusal) return json(402, { error: packageRefusal });
          if (!ctx.addAppReport(id, pending.title, dir, pending.heapMb)) return json(500, { error: 'Could not add the report.' });
          await addToReportsBook(entry);
          // A new report belongs to whoever sent it; the person who publishes only when that is nobody with an address.
          if (!setOwnerIfNone(id, pending.owner || (pending.meta || {} as Dict).by)) setOwnerIfNone(id, user.email);
        } else {
          await addToReportsBook(entry);
          // Existing report: the book records the new heapMb, but the report running in memory keeps the old level until
          // the next restart — assign it now (e.g. a report moved to a package declaring 2200 MB).
          // If the package declares no heapMb, KEEP the current level (a large report may take 3072 from reports.json) — clearing it drops to 800 MB.
          if (ctx.setPackageHeap && pending.heapMb) ctx.setPackageHeap(id, pending.heapMb);
        }
        // A returned string means activation FAILED. This value used to be thrown away, so the package
        // stayed at 'src' while still reporting success — a textbook silent failure.
        const activateError = await publishVersion(id, pending.v, user.email);
        if (activateError) {
          ctx.note(id, `activating package ${pending.v} FAILED: ${activateError}`);
          return json(422, { error: `Could not activate package ${pending.v}: ${activateError}` });
        }
        approvals.published(id, pending.v, user, found);
        if (opensMore && opensMore.off) ctx.rls.turnOff(id, user.email);

        // The preview was built with THIS very package, through the same buildOne with the same query set —
        // the file it produced is identical to what the live build would produce. Rebuilding would just rerun
        // 15–20 minutes of queries to get what already sits on disk, so carry it straight over.
        const stP = ctx.state[pid] || {};
        let added = 0, firstPeriod = '';
        for (const p of isSnap(id) ? listPeriods(pid) : listPeriods(pid).filter((x: Dict) => x.date === activePeriod(pid))) {                 // newest first: the first period becomes the active version
          const file = periodPath(pid, p.date);
          if (!fs.existsSync(file)) continue;
          if (lockOf(id, p.date)) { ctx.note(id, `period ${p.date} is locked: the preview's version was not carried over`); continue; }
          const points = (readJson(periodMeta(pid, p.date), null) || {} as Dict).so;
          if (points) ctx.runlog.append(id, points);
          savePeriod(id, p.date, file, 'carried from preview', p.at, periodInfo(pid, p.date));
          if (ctx.rls) ctx.rls.carry(pid, id, p.date);     // row-level security data travels with its period
          // The data model travels with its period: without this the Data model tab (and MCP get_data_model)
          // showed nothing for every period carried over at Activate (found 12.12.2026).
          const model = modelOf(pid, p.date);
          if (model) saveModel(id, p.date, model);
          if (!added) firstPeriod = p.date;
          added++;
          if (ctx.store && ctx.store.putPeriod) ctx.store.putPeriod(id, p.date, periodPath(id, p.date));
        }
        // Direct queries (live.js): the import data kept by the preview build travels too (or is cleared).
        if (ctx.checks) { try { ctx.checks.carry(pid, id); } catch (e) { ctx.note(id, `could not carry the checks of the preview: ${e.message}`); } }
        if (ctx.live) { try { ctx.live.carry(pid, id); } catch (e) { ctx.note(id, `live refresh: could not carry the kept data: ${e.message}`); } }
        if (added) {
          Object.assign(ctx.state[id], {
            phase: 'san-sang', error: '', step: '',
            builtAt: stP.builtAt || Date.now(), builtFor: stP.builtFor || firstPeriod, bytes: stP.bytes || 0,
            buildSec: stP.buildSec || 0, dataMb: stP.dataMb || 0, builtPeakMb: stP.builtPeakMb || 0,
          });
        }
        // The new package may label its periods by the last day of data (yesterday, last month): older than a period the old
        // package left behind, so «newest wins» would keep serving the old page.
        if (added && ctx.state[id] && hasPeriod(id, firstPeriod) && PERIOD.untilOf(specOf(id)) !== 'now') ctx.state[id].activePeriod = firstPeriod;
        if (chosen) {
          const s = plan.starts, off = { enabled: false }, rule = { enabled: true, times: chosen.time ? [String(chosen.time)] : s!.times };
          setSchedule(id, chosen.on === false ? { daily: off, weekly: off, monthly: off }
            : Object.assign(s!.keep ? { keep: s!.keep } : {}, s!.on === 'monthly' ? { daily: off, weekly: off, monthly: Object.assign({ doms: [1] }, rule) } : { daily: rule, weekly: off, monthly: off }));
          ctx.note(id, `${user.email} published it ${chosen.on === false ? 'without a schedule' : `with a ${s!.on} refresh at ${rule.times.join(', ')}`}`);
        }
        if (suggested && suggested.times) {
          const rule = { enabled: true, times: suggested.times }, off = { enabled: false };
          setSchedule(id, Object.assign(suggested.keep ? { keep: suggested.keep } : {}, suggested.on === 'monthly' ? { daily: off, weekly: off, monthly: Object.assign({ doms: [1] }, rule) } : { daily: rule, weekly: off, monthly: off }));
          ctx.note(id, `${user.email} accepted the suggested schedule (${suggested.on || 'daily'} ${suggested.times.join(', ')})`);
        }
        if (compared) { try { ctx.compare.published(id, comparison); } catch (e) { ctx.note(id, `the record of the comparison could not be kept: ${e.message}`); } }
        ctx.dropPreview(id);
        setPending(id, null);
        if (!added) ctx.enqueue(id, { by: user.email });
        if (isExternalNow) ctx.note(id, `${user.email} switched ${id.toUpperCase()} from a manually uploaded report to an app-built report`);
        ctx.note(id, added
          ? `${user.email} activated package ${pending.v} — carried ${added} period(s) over from the preview, no queries rerun`
          : `${user.email} activated package ${pending.v} — the preview has no build yet, must rebuild`);
        const sender = mail(pending.owner || '');
        if (pending.moi && sender && sender !== mail(user.email) && ctx.notifyMail) ctx.notifyMail([sender], { subject: `Published: ${pending.title}`, button: 'Open the report', path: `r/${encodeURIComponent(id)}`,
          lines: [`${user.email} published your report ${pending.title}.`, 'You are its owner. Nobody else except the admins can open it until you share it.'] });
        json(200, {
          ok: true, id, mang: added,
          message: added
            ? `Published ${id.toUpperCase()} with the preview data (period ${firstPeriod}).`
            : `Published ${id.toUpperCase()}. The first refresh is running.`,
        });
      }).catch((e) => {
        // Without this branch an error midway = nobody answers, the request hangs,
        // while the books are already half-written. At the very least, say so.
        console.log(`[cockpit] package activation FAILED: ${(e && e.stack) || e}`);
        json(500, { error: `Publishing failed: ${(e && e.message) || e}` });
      });
      return true;
    }

    // Download a code package: returns the file list, the browser zips it itself.
    if (req.method === 'GET' && p === '/_pkg_files') {
      if (!canEdit(user, String(url.searchParams.get('id') || ''))) { json(403, { error: 'You need edit access on this report.' }); return true; }
      const id = String(url.searchParams.get('id') || '').toLowerCase();
      const v = String(url.searchParams.get('v') || '');
      const r = ctx.REPORTS.filter((x: Dict) => x.id === id)[0];
      if (!r) { json(404, { error: 'No report with that code.' }); return true; }
      const it: Dict | undefined = versionList(r).items.filter((x) => x.v === v)[0];
      if (!it) { json(404, { error: `This report has no package ${v}.` }); return true; }
      // A package missing from DISK does not mean it is lost: `receivePackage` puts it in the store right at upload
      // time; only the boot-time restore loop pulls back just the ACTIVE version. This used to
      // return 410 «only in the book» — wrong, and it made users think old versions were gone for good.
      (async () => {
        let dir = it.dir;
        if (it.missing) {
          if (!(await restorePkg(id, v))) {
            json(410, { error: `Package ${v} is missing and cannot be restored.` });
            return;
          }
          dir = pkgDirFor(id, v);
        }
        try {
          const files = readTree(dir);
          if (!files.length) { json(404, { error: 'Package folder is empty.' }); return; }
          json(200, { ok: true, id, v, files, title: r.title });
        } catch (e) {
          json(500, { error: `Could not read package: ${e.message}` });
        }
      })();
      return true;
    }

    // The same question before going back to another version of the code.
    if (req.method === 'GET' && p === '/_version_plan') {
      const id = String(url.searchParams.get('id') || '');
      if (!ctx.state[id]) { json(404, { error: 'No such report.' }); return true; }
      if (!canEdit(user, id)) { json(403, { error: 'You need edit access on this report.' }); return true; }
      opensData(id, String(url.searchParams.get('v') || '')).then((w) => json(200, { rls: w, mayOpen: canOwn(user, id), used: publishedState(id, String(url.searchParams.get('v') || '')) })).catch((e) => json(500, { error: e.message }));
      return true;
    }

    if (req.method === 'POST' && p === '/_version_note') {
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || ''); const v = String(b.v || '');
        if (!ctx.state[id] && !books.pendingPkg[id]) return json(404, { error: 'No such report.' });
        if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
        const mt = String(b.note || '').trim();
        if (mt.length < 5) return json(422, { error: 'Description must be at least 5 characters.' });
        const err = setNote(id, v, mt, user.email);
        if (err) return json(422, { error: err });
        ctx.note(id, `edited description of code version ${v}`);
        json(200, { ok: true, message: 'Description saved.' });
      }).catch(failed(json));
      return true;
    }

    if (req.method === 'POST' && p === '/_version_delete') {
      readBody(req).then(async (b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || ''); const v = String(b.v || '');
        if (!ctx.state[id]) return json(404, { error: 'No such report.' });
        if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
        const err = await deleteVersion(id, v);
        if (err) return json(422, { error: err });
        json(200, { ok: true, message: `Version ${v} deleted.` });
      }).catch(failed(json));
      return true;
    }

    if (req.method === 'POST' && p === '/_version_activate') {
      // async: publishVersion may have to wait to fetch the package from the store (a few hundred ms).
      readBody(req).then(async (b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || ''); const v = String(b.v || '');
        if (!ctx.state[id]) return json(404, { error: 'No such report.' });
        if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
        // This is the way BACK, not a way around Publish: until 23.12.2026 an editor could use it to put a draft in front of readers.
        const used = publishedState(id, v), known = v === 'src' || ((books.versions[id] || {} as Dict).items || []).some((x: Dict) => x.v === v);
        if (known && used === 'never') return json(409, { error: `${v} was never published. Review it as a draft and publish it.`, never: true });
        if (known && used === 'unknown') {
          if (!(admin || EDITOR_PKG)) return json(403, { error: `Dixi has no record that ${v} was published. Only an admin can use it.` });
          if (b.unknownOk !== true) return json(409, { error: `Dixi has no record that ${v} was published. Confirm that its numbers were reviewed.`, unknown: true });
        }
        const opensMore = await opensData(id, v);
        if (refuseOpenData(opensMore, b, user, id, json)) return;
        const err = await publishVersion(id, v, user.email);
        if (err) return json(422, { error: err });
        if (opensMore && opensMore.off) ctx.rls.turnOff(id, user.email);
        if (noQueries(specOf(id))) { ctx.enqueue(id, { by: user.email }); return json(200, { ok: true, active: v, hint: 'The page is being built.' }); }      // nothing to refresh, so nobody would
        json(200, { ok: true, active: v, hint: 'Refresh the report to apply it.' });
      }).catch((e) => json(500, { error: String((e && e.message) || e) }));
      return true;
    }

    // A version nobody published goes through the preview again.
    if (req.method === 'POST' && p === '/_version_draft') {
      readBody(req).then(async (b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || ''), v = String(b.v || '');
        if (!ctx.state[id]) return json(404, { error: 'No such report.' });
        if (!admin && !(EDITOR_PKG && canEdit(user, id))) return json(403, { error: 'Only admins can open a version as a draft.' });
        const now = ctx.state[`${id}-preview`];
        if (now && now.phase === 'dang-dung') return json(409, { error: 'The preview is still running. Try again when the run is complete.' });
        const r = await draftFromVersion(id, v, user.email);
        if (r.error) return json(422, { error: r.error });
        json(200, { ok: true, preview: r.preview, message: `Version ${v} is open as a draft. Review the preview when it is complete, then click Publish.` });
      }).catch((e) => json(500, { error: String((e && e.message) || e) }));
      return true;
    }

    return false;
  };
};
