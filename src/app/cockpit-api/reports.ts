// cockpit-api/reports.ts — the list of reports: samples, Trash, uploaded reports, names and display codes, types and topics, memory limit, data model.
// /_cockpit · /_samples/install · /_trash · /_external · /_rename · /_heap · /_item · /_item/blocked · /_topics · /_datamodel

import type { Dict } from '../types/core.js';
import crypto = require('node:crypto');
import fs = require('node:fs');
import path = require('node:path');
import { mail, readBody, failed } from '../lib/http-util.js';
import { books, ctx, storeBook, cleanTopic } from '../cockpit-core/books.js';
import {
  setExternal, dropFromExternalBook, dropFromReportsBook, editExternalBook, addToReportsBook, TRASH_DAYS, trashDir, setTrash, inTrash, HEAP_SAN,
  setHeap, setTitle,
} from '../cockpit-core/library.js';
import { TYPES, ICONS, COLORS, typeOf, topicOf, iconOf, colorOf, dataOf, setType, setTopic, setLook, renameTopic, hostsOf, setHosts, outsideOf, publishVersion } from '../cockpit-core/items.js';
import { CODE_RE, baseIdOf, codeOf, codeInUse, setCode } from '../cockpit-core/labels.js';
import { modelOf, modelPeriods } from '../cockpit-core/records.js';
import { canEdit, canOwn, ownersOf, setOwnerIfNone } from '../cockpit-core/access.js';
import { pkgDirFor, registerVersion } from '../cockpit-core/packages.js';
import { listPeriods, savePeriod, specOf } from '../cockpit-core/periods.js';
import { refusal } from '../cockpit-core/limits.js';
import { snapshot } from '../cockpit-core/snapshot.js';
import samples = require('../cockpit-core/samples.js');
import { noQueries } from '../reports/appspec.js';
import appnet = require('../lib/appnet.js');

export = () => {
  // ── Getting started: sample reports (15.12.2026) ─────────────────────────────────────────────────────────────
  // One click gives a fresh install something real to look at: three finished demo reports, one report that refreshes
  // (charts and row-level security on the sample table — refresh, schedule, e-mail, Excel all work on it) and that table,
  // also for Explore. Fictional company («Harbor Lane Market»). Ids start with «sample-», so they are easy to spot and delete.
  async function installSample(id: string, title: any, files: any[], by: string) {
    const problem = ctx.checkPackage(files);
    if (problem) throw new Error(problem);
    const v = registerVersion(id, files, { by, specVersion: 'sample-2', note: 'Sample report' });
    const dir = pkgDirFor(id, v);
    if (!ctx.addAppReport(id, title, dir, 0)) throw new Error('Could not add the sample report.');
    await addToReportsBook({ id, title, version: v, heapMb: 0 });
    setOwnerIfNone(id, by);
    const e = await publishVersion(id, v, by);
    if (e) throw new Error(e);
    ctx.enqueue(id, { by });
  }

  function sampleRows() {
    // 2 years × 12 months × 9 stores × 3 categories, deterministic: same numbers on every install.
    let seed = 20261215; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const ch = [['North', 'Riverside'], ['North', 'Old Town'], ['North', 'Hillcrest'], ['Central', 'Midtown'], ['Central', 'Market Sq.'], ['Central', 'Lakeside'], ['South', 'Bayfront'], ['South', 'Southpoint'], ['South', 'Seaview']];
    const out: any[] = [];
    const categories: [string, number][] = [['Fresh', 21000], ['Grocery', 34000], ['Household', 12000]];
    for (const year of [2025, 2026]) for (let m = 1; m <= 12; m++) for (const [region, name] of ch) for (const [cat, base] of categories) {
      const rev = Math.round(base * (0.8 + rnd() * 0.4) * (year === 2026 ? 1.06 : 1));
      out.push([`${year}-${String(m).padStart(2, '0')}-01`, region, 'Harbor Lane ' + name, cat, rev, Math.round(rev / (18 + rnd() * 8)), Math.round(rev * (0.005 + rnd() * 0.02))]);
    }
    return out;
  }

  return ({ req, res, url, user, admin, json, p }: Dict) => {
    if (req.method === 'GET' && p === '/_cockpit') {
      // Every open page asks every 10 seconds, and nearly always nothing changed. The page sends back the tag of what it has
      // (?have=…) and then gets two words instead of the whole list (over 1 MB with 300 reports).
      const all = JSON.stringify(snapshot(user)), tag = crypto.createHash('sha256').update(all).digest('base64url').slice(0, 22);
      if (url.searchParams.get('have') === tag) json(200, { same: true });
      else { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(`${all.slice(0, -1)},"tag":"${tag}"}`); }
      return true;
    }

    if (req.method === 'POST' && p === '/_samples/install') {
      if (!admin) { json(403, { error: 'Only admins can load sample reports.' }); return true; }
      readBody(req).then(async (b) => {
        const added: any[] = [], dropped: any = [];
        // only: 'live' = the report that refreshes and its table, without the finished pages (livedemo-seed.js brings its own).
        for (const { id, title, file } of b && b.only === 'live' ? [] : samples.pages()) {
          if (ctx.state[id] || inTrash(id)) continue;
          if (refusal('beforeCreateReport', { id, title, user: user.email, source: 'sample' })) { dropped.push(id); continue; }
          setExternal(books.external.filter((e: Dict) => e.id !== id).concat([{ id, title, note: 'Sample report with fictional data. It can be deleted at any time.' }]));
          if (ctx.addExternal) ctx.addExternal(id, title);
          setOwnerIfNone(id, user.email);
          const samplePage = path.join(ctx.WORK, id, 'sample-upload.html');
          fs.mkdirSync(path.dirname(samplePage), { recursive: true });
          fs.copyFileSync(file, samplePage);
          savePeriod(id, ctx.vnDate(), samplePage, 'sample');
          added.push(id);
        }
        // The table first: the refreshable sample report reads it.
        let changed = false;
        if (ctx.createSampleTable) {
          try {
            changed = ctx.createSampleTable(samples.TABLE, 'Sample sales (Harbor Lane)', [
              { name: 'month', type: 'DATE' }, { name: 'region', type: 'STRING' }, { name: 'store', type: 'STRING' }, { name: 'category', type: 'STRING' },
              { name: 'revenue', type: 'NUMBER' }, { name: 'orders', type: 'INTEGER' }, { name: 'shrinkage', type: 'NUMBER' }], sampleRows(), user.email);
          } catch (e) { console.log(`[samples] sample table: ${e.message}`); }
        }
        let model = false;
        if (ctx.createSampleModel) try { model = await ctx.createSampleModel(user, samples.MODEL); } catch (e) { console.log(`[samples] sample model: ${e.message}`); }
        const live = samples.livePackage();
        if (live && !ctx.state[samples.LIVE] && !inTrash(samples.LIVE)) {
          if (refusal('beforeCreateReport', { id: samples.LIVE, title: live.spec.title, user: user.email, source: 'sample' })) dropped.push(samples.LIVE);
          else { await installSample(samples.LIVE, live.spec.title, live.files, user.email); added.push(samples.LIVE); }
        }
        console.log(`[samples] ${user.email} loaded: ${added.join(', ') || 'nothing new'}${changed ? ' + sample_sales table' : ''}${model ? ' + its model' : ''}`);
        json(200, { ok: true, added: added, table: changed, model, skipped: dropped,
          message: added.length || changed || model ? `Added ${added.length} sample report${added.length === 1 ? '' : 's'}${model ? ' and sample data for Explore' : ''}.` + (dropped.length ? ` ${dropped.length} skipped: the limit on reports is reached.` : '')
            : 'The sample reports are already loaded.' });
      }).catch((e: any) => json(500, { error: String((e && e.message) || e) }));
      return true;
    }

    // Trash: restore a deleted report exactly as it was, or erase it for good (admins only).
    if (req.method === 'POST' && p === '/_trash') {
      readBody(req).then(async (b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || '').toLowerCase();
        const entry = books.trash.find((x: Dict) => x.id === id);
        if (!entry) return json(404, { error: 'This item is not in Trash.' });
        const isOwner = (entry.chu || []).map(mail).includes(mail(user.email));
        if (b.action === 'purge') {
          if (!ctx.isAdmin(user)) return json(403, { error: 'Only admins can delete items permanently.' });
          try { fs.rmSync(trashDir(id), { recursive: true, force: true }); if (ctx.compare) ctx.compare.forget(id); if (ctx.assistant) ctx.assistant.forget(id); } catch (e) { /* ignore */ }
          setTrash(books.trash.filter((x: Dict) => x.id !== id));
          console.log(`[cockpit] ${user.email} erased ${id} from Trash for good`);
          return json(200, { ok: true, message: `${entry.title} was permanently deleted.` });
        }
        if (b.action !== 'restore') return json(400, { error: 'Unknown action.' });
        if (!ctx.isAdmin(user) && !isOwner) return json(403, { error: 'Only the report owner or an admin can restore this report.' });
        if (ctx.state[id]) return json(409, { error: `Code ${id.toUpperCase()} is in use by another report.` });
        const trashed = trashDir(id), target = path.join(ctx.WORK, id);
        try {
          if (fs.existsSync(trashed)) {
            fs.rmSync(target, { recursive: true, force: true });
            try { fs.renameSync(trashed, target); } catch (e) { fs.cpSync(trashed, target, { recursive: true }); fs.rmSync(trashed, { recursive: true, force: true }); }
          }
        } catch (e) { return json(500, { error: `Could not restore the files: ${e.message}` }); }
        if (entry.kieu === 'tuKho') {
          await addToReportsBook(entry.entry);
          const ok = ctx.addFromStore ? await ctx.addFromStore(entry.entry) : false;
          if (!ok) return json(500, { error: 'The files were restored, but the report package could not be loaded. Try again.' });
        } else {
          const xa = await storeBook('external.json');
          setExternal((xa || books.external).filter((e: Dict) => e && e.id !== id).concat([entry.entry]));
          if (ctx.addExternal) ctx.addExternal(id, entry.entry.title || entry.title);
        }
        if (ctx.state[id] && entry.activePeriod) ctx.state[id].activePeriod = entry.activePeriod;
        setTrash(books.trash.filter((x: Dict) => x.id !== id));
        ctx.note(id, `${user.email} restored the report from Trash`);
        console.log(`[cockpit] ${user.email} restored ${id} from Trash`);
        json(200, { ok: true, id, message: `${entry.title} restored.` });
      }).catch((e) => json(500, { error: String((e && e.message) || e) }));
      return true;
    }

    // Add / remove EXTERNAL reports — no app redeploy needed.
    if (req.method === 'POST' && p === '/_external') {
      if (!admin) { json(403, { error: 'No access.' }); return true; }
      readBody(req).then(async (b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        // Re-read the book from the store before writing: someone else (or another work session) may
        // have just added a report straight to the store; overwriting with the in-memory copy would erase theirs.
        if (ctx.store && ctx.store.getBook) {
          try {
            const xa = await ctx.store.getBook('external.json');
            if (Array.isArray(xa)) {
              const have = new Set<any>(books.external.map((e: Dict) => e.id));
              const added = xa.filter((e) => e && e.id && !have.has(e.id));
              if (added.length) {
                books.external = books.external.concat(added);
                for (const e of added) if (ctx.addExternal) ctx.addExternal(e.id, e.title || e.id);
              }
            }
          } catch (e) { /* unreadable: use the copy we have */ }
        }
        const id = String(b.id || '').toLowerCase();
        if (b.remove) {
          const isExternal = books.external.some((e: Dict) => e.id === id);
          const isFromStore = books.reportsBook.some((e: Dict) => e.id === id);
          // Reports declared in reports.json live in the app source — removing them here makes them reappear on the next boot.
          if (!isExternal && !isFromStore) {
            return json(422, { error: 'Built-in reports cannot be removed.' });
          }
          const periodCount = listPeriods(id).length;
          const name = ((ctx.REPORTS || []).find((x: Dict) => x.id === id) || {} as Dict).title || id;
          const entry = {
            id, title: name, kieu: isFromStore ? 'tuKho' : 'ngoai',
            entry: Object.assign({}, (isFromStore ? books.reportsBook : books.external).find((e: Dict) => e.id === id) || { id, title: name }),
            by: mail(user.email), at: Date.now(), chu: ownersOf(id).filter((g) => g.kieu === 'nguoi').map((g) => g.id),
            activePeriod: (ctx.state[id] || {} as Dict).activePeriod || '',
          };
          // The entry in Trash first: when it cannot be saved, nothing has moved yet. Then the periods (and their row-level security
          // data), and only then the report is dropped, so nothing is lost.
          const others = books.trash.filter((x: Dict) => x.id !== id);
          setTrash(others.concat([entry]));
          const source = path.join(ctx.WORK, id), target = trashDir(id);
          try {
            fs.mkdirSync(path.dirname(target), { recursive: true });
            if (fs.existsSync(source)) {                                 // not there = a delete that stopped half-way: what is in Trash stays
              fs.rmSync(target, { recursive: true, force: true });
              try { fs.renameSync(source, target); } catch (e) { fs.cpSync(source, target, { recursive: true }); fs.rmSync(source, { recursive: true, force: true }); }
            }
          } catch (e) { try { setTrash(others); } catch { /* it stays listed in Trash */ } return json(500, { error: `Could not move the report to Trash: ${e.message}` }); }
          if (isFromStore) await dropFromReportsBook(id);
          if (isExternal) await dropFromExternalBook(id);
          if (isFromStore && ctx.removeReportFromStore) ctx.removeReportFromStore(id);
          else if (ctx.removeExternal) ctx.removeExternal(id);
          console.log(`[cockpit] ${user.email} moved ${id} to Trash (${periodCount} period(s) kept for ${TRASH_DAYS} days)`);
          return json(200, {
            ok: true, removed: id, trashed: true,
            message: `${name} moved to Trash. You can restore it for ${TRASH_DAYS} days.`,
          });
        }
        if (b.edit) {
          const current = books.external.filter((e: Dict) => e.id === id)[0];
          if (!current) return json(404, { error: 'No external report with that code.' });
          const name = String(b.title || current.title || id).trim() || current.title || id;
          setExternal(books.external.map((e: Dict) => (e.id === id ? Object.assign({}, e, { title: name, note: String(b.note || '') }) : e)));
          if (ctx.addExternal) ctx.addExternal(id, name);
          ctx.note(id, `${user.email} edited the external report name/note`);
          return json(200, { ok: true, id, message: 'Name and note saved.' });
        }
        if (!/^[a-z0-9][a-z0-9-]{0,38}$/.test(id)) return json(422, { error: 'Report code: lowercase letters, digits and hyphens only.' });
        if (ctx.state[id]) return json(409, { error: `Code ${id} already exists.` });
        const reportRefusal = refusal('beforeCreateReport', { id, title: String(b.title || id), user: user.email, source: 'external' });
        if (reportRefusal) return json(402, { error: reportRefusal });
        const codeOwner = codeInUse(id);
        if (codeOwner) return json(409, { error: `Code ${String(id).toUpperCase()} is already used by report ${codeOwner}.` });
        setExternal(books.external.concat([{ id, title: String(b.title || id), note: String(b.note || '') }]));
        if (ctx.addExternal) ctx.addExternal(id, String(b.title || id));
        setOwnerIfNone(id, b.chu || user.email);   // no report is ever born without an owner
        json(200, { ok: true, id, message: `Added ${id}. Upload a file from Manage.` });
      }).catch(failed(json));
      return true;
    }

    // Change the display name. Works for EVERY report — including those declared in the source code,
    // because the name is only what readers see, not the identifier.
    if (req.method === 'POST' && p === '/_rename') {
      readBody(req).then(async (b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || '').toLowerCase();
        if (!ctx.state[id]) return json(404, { error: 'No report with that code.' });
        if (!canOwn(user, id)) return json(403, { error: 'Only the report owner can do this.' });
        const name = String(b.title == null ? '' : b.title).trim().slice(0, 120);
        if (!name) return json(422, { error: 'Display name cannot be empty.' });
        setTitle(id, name);
        if (ctx.setTitle) ctx.setTitle(id, name);
        // The display code can change, because it is NOT the key. Block duplicate codes: two reports with the same code
        // cannot be told apart by readers, while the app keeps running fine so nobody notices.
        if (typeof b.ma === 'string') {
          const m = b.ma.trim().toUpperCase();
          if (m && !CODE_RE.test(m)) {
            return json(422, { error: 'Code must start with a letter and use only A–Z, 0–9 and hyphens (max 12).' });
          }
          const duplicates = Object.keys(books.codes).filter((k) => k !== baseIdOf(id) && books.codes[k] === m)[0];
          if (m && duplicates) return json(422, { error: `Code ${m} is already used by another report (${duplicates}).` });
          if (m !== codeOf(id)) {
            setCode(id, m);
            ctx.note(id, `${user.email} changed the display code to ${m || baseIdOf(id).toUpperCase()}`);
          }
        }
        // The source note only makes sense for manually uploaded reports.
        if (typeof b.note === 'string') await editExternalBook(id, { note: String(b.note).slice(0, 300) });
        ctx.note(id, `${user.email} renamed it to “${name}”`);
        json(200, { ok: true, id, title: name, message: `Renamed to “${name}”.` });
      }).catch((e) => {
        console.log(`[cockpit] rename FAILED: ${(e && e.stack) || e}`);
        json(500, { error: `Rename failed: ${(e && e.message) || e}` });
      });
      return true;
    }

    // Memory cap of the build run for ONE report (08.12.2026). Admins only: this is a SHARED resource
    // of the whole pod (4 GB), not the report owner's own business. mb = 0 → clear the setting, follow the package.
    if (req.method === 'POST' && p === '/_heap') {
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        if (!ctx.isAdmin(user)) return json(403, { error: 'Only admins can change the memory limit.' });
        const id = String(b.id || '').toLowerCase();
        const r = (ctx.REPORTS || []).find((x: Dict) => x.id === id);
        if (!r || !ctx.state[id]) return json(404, { error: 'No report with that code.' });
        if (r.external) return json(422, { error: 'Uploaded reports have no memory limit.' });
        const ceiling = ctx.HEAP_CEILING || 3072;
        const mb = Math.round(Number(b.mb) || 0);
        if (mb && (mb < HEAP_SAN || mb > ceiling)) {
          return json(422, { error: `Memory limit must be between ${HEAP_SAN} and ${ceiling} MB, or empty for the package default.` });
        }
        const current = books.heaps[id] || 0;
        setHeap(id, mb);
        const appliedMb = ctx.heapOf ? ctx.heapOf(id) : mb;
        ctx.note(id, `${user.email} set memory cap: ${mb ? mb + ' MB' : 'per package'} (was: ${current ? current + ' MB' : 'per package'}) → next run uses ${appliedMb} MB`);
        json(200, { ok: true, id, heapDat: mb, heapMb: appliedMb,
          message: `${codeOf(id)}: next run uses ${appliedMb} MB${mb ? '' : ' (package default)'}.` });
      }).catch((e) => {
        console.log(`[cockpit] heap FAILED: ${(e && e.stack) || e}`);
        json(500, { error: 'Could not save the memory limit.' });
      });
      return true;
    }

    // Type (report or app), topic, and the icon and color of an app. None of them touches the display code, the link or who may open it.
    // The topic is a label like the name, and so is the look: every editor sets them. The type decides what the item shows (its age, its tabs): admins only.
    if (req.method === 'POST' && p === '/_item') {
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || '');
        if (!ctx.state[id]) return json(404, { error: 'No such report.' });
        if (!canEdit(user, baseIdOf(id))) return json(403, { error: 'You need edit access on this report.' });
        if (b.type !== undefined && b.type !== typeOf(id)) {
          if (!ctx.isAdmin(user)) return json(403, { error: 'Only admins can change the type.' });
          if (!TYPES.includes(b.type)) return json(422, { error: 'The type is "report" or "app".' });
          if (b.type === 'report' && noQueries(specOf(id))) return json(422, { error: 'This app has no queries, so it cannot be a report.' });
          setType(id, b.type);
          ctx.note(id, `${user.email} set the type: ${b.type}`);
        }
        if (typeof b.topic === 'string' && cleanTopic(b.topic) !== topicOf(id)) {
          setTopic(id, b.topic);
          ctx.note(id, `${user.email} set the topic: ${topicOf(id) || '(none)'}`);
        }
        if (b.icon !== undefined || b.color !== undefined) {
          const icon = String(b.icon ?? iconOf(id)), color = String(b.color ?? colorOf(id));
          if (typeOf(id) !== 'app') return json(422, { error: 'Only an app has an icon and a color.' });
          if ((icon && !Object.hasOwn(ICONS, icon)) || !Object.hasOwn(COLORS, color)) return json(422, { error: 'Choose one of the icons and colors in the list.' });
          if (icon !== iconOf(id) || color !== colorOf(id)) { setLook(id, icon, color); ctx.note(id, `${user.email} set the icon: ${icon || 'first letter'}, ${color}`); }
        }
        // Where a page may send its data and what people type into it: that is for an admin to decide.
        if (b.hosts !== undefined) {
          const { hosts, error } = appnet.clean(b.hosts);
          if (!ctx.isAdmin(user)) return json(403, { error: 'Only admins can allow an address.' });
          if (error) return json(422, { error });
          if (hosts.join() !== hostsOf(id).join()) { setHosts(id, hosts); ctx.note(id, `${user.email} set the allowed addresses: ${hosts.join(', ') || '(none)'}`); }
        }
        json(200, { ok: true, id, type: typeOf(id), topic: topicOf(id), data: dataOf(id), hosts: hostsOf(id), message: 'Saved.' });
      }).catch((e) => json(500, { error: String((e && e.message) || e) }));
      return true;
    }
    // Which addresses the page uses that nobody allowed, and whether Dixi blocks them: asked by the ✎ dialog, and after an upload.
    if (req.method === 'GET' && p === '/_item/blocked') {
      const id = String(url.searchParams.get('id') || '');
      if (!ctx.state[id] || !canEdit(user, baseIdOf(id))) json(404, { error: 'No such report.' });
      else { const o = outsideOf(id); json(200, { id, hosts: hostsOf(id), closed: o.closed, blocked: o.closed ? o.addresses : [], open: o.closed ? [] : o.addresses }); }
      return true;
    }

    // Rename a topic on every item that has it, or remove it (to = ''). It shows on everyone's list, so it is for admins.
    if (req.method === 'POST' && p === '/_topics') {
      if (!ctx.isAdmin(user)) { json(403, { error: 'Only admins can change a topic everywhere.' }); return true; }
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const from = String(b.from || ''), to = cleanTopic(b.to), n = renameTopic(from, to);
        if (!n) return json(404, { error: 'No item has this topic.' });
        console.log(`[cockpit] ${user.email} ${to ? `renamed topic ${from} to ${to}` : `removed topic ${from}`} (${n})`);
        json(200, { ok: true, count: n, message: to ? 'Topic renamed.' : 'Topic removed.' });
      }).catch((e) => json(500, { error: String((e && e.message) || e) }));
      return true;
    }

    // Data model of ONE period: dataset names, columns, row counts, the source. For people who can edit the report — the only
    // ones who can open its drawer. (VIEW access was enough until 19.12.2026, although no viewer had a screen that used it.)
    if (req.method === 'GET' && p === '/_datamodel') {
      const id = String(url.searchParams.get('id') || '');
      const period = String(url.searchParams.get('period') || '');
      if (!ctx.state[id]) { json(404, { error: 'No report with that code.' }); return true; }
      if (!canEdit(user, id.replace(/-preview$/, ''))) { json(403, { error: 'You need edit access on this report.' }); return true; }
      // Row-level security: the model holds full row counts and sample rows — only people who see all data get it.
      if (ctx.rls && ctx.rls.isOn(id) && ctx.rls.scopeFor(user, id)) {
        json(200, { id, ky: period, model: null, coKy: [] as any[], note: 'This report uses row-level security: the data model is shown only to people who can see all data.' });
        return true;
      }
      json(200, { id, ky: period, model: modelOf(id, period), coKy: modelPeriods(id) });
      return true;
    }

    return false;
  };
};
