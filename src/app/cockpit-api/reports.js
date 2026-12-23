'use strict';
// cockpit-api/reports.js — the list of reports: samples, Trash, uploaded reports, names and display codes, kinds, memory limit, data model.
// /_cockpit · /_samples/install · /_trash · /_external · /_rename · /_heap · /_kinds · /_tag · /_datamodel
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { mail, readBody } = require('../http-util.js');
const { books, ctx, storeBook, DEFAULT_KINDS, kindSlug } = require('../cockpit-core/books.js');
const {
  setExternal, dropFromExternalBook, dropFromReportsBook, editExternalBook, addToReportsBook, TRASH_DAYS, trashDir, setTrash, inTrash, HEAP_SAN,
  setHeap, setTitle,
} = require('../cockpit-core/library.js');
const { setKind, kindOfReport, setReportKind, useCount, CODE_RE, baseIdOf, codeOf, codeInUse, setCode } = require('../cockpit-core/labels.js');
const { modelOf, modelPeriods } = require('../cockpit-core/records.js');
const { canEdit, canOwn, ownersOf, setOwnerIfNone } = require('../cockpit-core/access.js');
const { pkgDirFor, registerVersion, activateVersion } = require('../cockpit-core/packages.js');
const { listPeriods, savePeriod } = require('../cockpit-core/periods.js');
const { refusal } = require('../cockpit-core/limits.js');
const { snapshot } = require('../cockpit-core/snapshot.js');

module.exports = () => {
  // ── Getting started: sample reports (15.12.2026) ─────────────────────────────────────────────────────────────
  // One click gives a fresh install something real to look at: three finished demo reports, one refreshable report
  // (a code package with generated data — refresh, schedule, e-mail, Excel all work on it) and a sample table for
  // Explore. Fictional company («Harbor Lane Market»). Ids start with «sample-», so they are easy to spot and delete.
  async function installSample(id, title, files, by) {
    const problem = ctx.checkPackage(files);
    if (problem) throw new Error(problem);
    const v = registerVersion(id, files, { by, specVersion: 'sample-1', note: 'Sample report' });
    const dir = pkgDirFor(id, v);
    if (!ctx.addAppReport(id, title, dir, 0)) throw new Error('Could not add the sample report.');
    await addToReportsBook({ id, title, version: v, heapMb: 0 });
    setOwnerIfNone(id, by);
    const e = await activateVersion(id, v, by);
    if (e) throw new Error(e);
    ctx.enqueue(id, { by });
  }

  function sampleRows() {
    // 2 years × 12 months × 9 stores × 3 categories, deterministic: same numbers on every install.
    let seed = 20261215; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const ch = [['North', 'Riverside'], ['North', 'Old Town'], ['North', 'Hillcrest'], ['Central', 'Midtown'], ['Central', 'Market Sq.'], ['Central', 'Lakeside'], ['South', 'Bayfront'], ['South', 'Southpoint'], ['South', 'Seaview']];
    const out = [];
    /** @type {[string, number][]} */
    const categories = [['Fresh', 21000], ['Grocery', 34000], ['Household', 12000]];
    for (const year of [2025, 2026]) for (let m = 1; m <= 12; m++) for (const [region, name] of ch) for (const [cat, base] of categories) {
      const rev = Math.round(base * (0.8 + rnd() * 0.4) * (year === 2026 ? 1.06 : 1));
      out.push([`${year}-${String(m).padStart(2, '0')}-01`, region, 'Harbor Lane ' + name, cat, rev, Math.round(rev / (18 + rnd() * 8)), Math.round(rev * (0.005 + rnd() * 0.02))]);
    }
    return out;
  }

  return ({ req, res, url, user, admin, json, p }) => {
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
      (async () => {
        const root = path.join(ctx.ROOT, 'samples');
        const added = [], dropped = [];
        let man = [];
        try { man = JSON.parse(fs.readFileSync(path.join(root, 'static', 'manifest.json'), 'utf8')); } catch (e) { /* none in this image */ }
        for (const m of man) {
          const id = 'sample-' + String(m.id).replace(/[^a-z0-9-]/g, '');
          const file = path.join(root, 'static', `${m.id}.html`);
          if (ctx.state[id] || inTrash(id) || !fs.existsSync(file)) continue;
          if (refusal('beforeCreateReport', { id, title: String(m.title || id), user: user.email, source: 'sample' })) { dropped.push(id); continue; }
          setExternal(books.external.filter((e) => e.id !== id).concat([{ id, title: String(m.title || id), note: 'Sample report with fictional data. It can be deleted at any time.' }]));
          if (ctx.addExternal) ctx.addExternal(id, String(m.title || id));
          setOwnerIfNone(id, user.email);
          const samplePage = path.join(ctx.WORK, id, 'sample-upload.html');
          fs.mkdirSync(path.dirname(samplePage), { recursive: true });
          fs.copyFileSync(file, samplePage);
          savePeriod(id, ctx.vnDate(), samplePage, 'sample');
          added.push(id);
        }
        const pk = path.join(root, 'sales-package'), idp = 'sample-sales';
        if (fs.existsSync(path.join(pk, 'spec.json')) && !ctx.state[idp] && !inTrash(idp) && refusal('beforeCreateReport', { id: idp, title: 'Sample sales', user: user.email, source: 'sample' })) dropped.push(idp);
        else if (fs.existsSync(path.join(pk, 'spec.json')) && !ctx.state[idp] && !inTrash(idp)) {
          {
            const spec = JSON.parse(fs.readFileSync(path.join(pk, 'spec.json'), 'utf8'));
            delete spec.rls;
            Object.assign(spec, { title: 'Harbor Lane — Sales by region (sample)', version: 'sample-1' });
            const files = [{ path: 'spec.json', content: JSON.stringify(spec, null, 1) }];
            (function walk(rel) {
              for (const d of fs.readdirSync(path.join(pk, rel), { withFileTypes: true })) {
                const r = rel ? `${rel}/${d.name}` : d.name;
                if (d.isDirectory()) walk(r);
                else if (r !== 'spec.json') files.push({ path: r, content: fs.readFileSync(path.join(pk, r), 'utf8') });
              }
            })('');
            await installSample(idp, spec.title, files, user.email);
            added.push(idp);
          }
        }
        let changed = false;
        if (ctx.createSampleTable) {
          try {
            changed = ctx.createSampleTable('sample_sales', 'Sample sales (Harbor Lane)', [
              { name: 'month', type: 'DATE' }, { name: 'region', type: 'STRING' }, { name: 'store', type: 'STRING' }, { name: 'category', type: 'STRING' },
              { name: 'revenue', type: 'NUMBER' }, { name: 'orders', type: 'INTEGER' }, { name: 'shrinkage', type: 'NUMBER' }], sampleRows(), user.email);
          } catch (e) { console.log(`[samples] sample table: ${e.message}`); }
        }
        console.log(`[samples] ${user.email} loaded: ${added.join(', ') || 'nothing new'}${changed ? ' + sample_sales table' : ''}`);
        json(200, { ok: true, added: added, table: changed, skipped: dropped,
          message: added.length || changed ? `Added ${added.length} sample report${added.length === 1 ? '' : 's'}${changed ? ' and a sample table for Explore' : ''}.` + (dropped.length ? ` ${dropped.length} skipped: the limit on reports is reached.` : '')
            : 'The sample reports are already loaded.' });
      })().catch((e) => json(500, { error: String((e && e.message) || e) }));
      return true;
    }

    // Trash: restore a deleted report exactly as it was, or erase it for good (admins only).
    if (req.method === 'POST' && p === '/_trash') {
      readBody(req).then(async (b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || '').toLowerCase();
        const entry = books.trash.find((x) => x.id === id);
        if (!entry) return json(404, { error: 'This item is not in Trash.' });
        const isOwner = (entry.chu || []).map(mail).includes(mail(user.email));
        if (b.action === 'purge') {
          if (!ctx.isAdmin(user)) return json(403, { error: 'Only admins can delete items permanently.' });
          try { fs.rmSync(trashDir(id), { recursive: true, force: true }); if (ctx.compare) ctx.compare.forget(id); if (ctx.assistant) ctx.assistant.forget(id); } catch (e) { /* ignore */ }
          setTrash(books.trash.filter((x) => x.id !== id));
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
          setExternal((xa || books.external).filter((e) => e && e.id !== id).concat([entry.entry]));
          if (ctx.addExternal) ctx.addExternal(id, entry.entry.title || entry.title);
        }
        if (ctx.state[id] && entry.activePeriod) ctx.state[id].activePeriod = entry.activePeriod;
        setTrash(books.trash.filter((x) => x.id !== id));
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
              const have = new Set(books.external.map((e) => e.id));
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
          const isExternal = books.external.some((e) => e.id === id);
          const isFromStore = books.reportsBook.some((e) => e.id === id);
          // Reports declared in reports.json live in the app source — removing them here makes them reappear on the next boot.
          if (!isExternal && !isFromStore) {
            return json(422, { error: 'Built-in reports cannot be removed.' });
          }
          const periodCount = listPeriods(id).length;
          const name = ((ctx.REPORTS || []).find((x) => x.id === id) || {}).title || id;
          const entry = {
            id, title: name, kieu: isFromStore ? 'tuKho' : 'ngoai',
            entry: Object.assign({}, (isFromStore ? books.reportsBook : books.external).find((e) => e.id === id) || { id, title: name }),
            by: mail(user.email), at: Date.now(), chu: ownersOf(id).filter((g) => g.kieu === 'nguoi').map((g) => g.id),
            activePeriod: (ctx.state[id] || {}).activePeriod || '',
          };
          // Move the periods (and their row-level security data) aside BEFORE dropping the report, so nothing is lost.
          const source = path.join(ctx.WORK, id), target = trashDir(id);
          try {
            fs.rmSync(target, { recursive: true, force: true });
            fs.mkdirSync(path.dirname(target), { recursive: true });
            if (fs.existsSync(source)) {
              try { fs.renameSync(source, target); } catch (e) { fs.cpSync(source, target, { recursive: true }); fs.rmSync(source, { recursive: true, force: true }); }
            }
          } catch (e) { return json(500, { error: `Could not move the report to Trash: ${e.message}` }); }
          if (isFromStore) await dropFromReportsBook(id);
          if (isExternal) await dropFromExternalBook(id);
          if (isFromStore && ctx.removeReportFromStore) ctx.removeReportFromStore(id);
          else if (ctx.removeExternal) ctx.removeExternal(id);
          setTrash(books.trash.filter((x) => x.id !== id).concat([entry]));
          console.log(`[cockpit] ${user.email} moved ${id} to Trash (${periodCount} period(s) kept for ${TRASH_DAYS} days)`);
          return json(200, {
            ok: true, removed: id, trashed: true,
            message: `${name} moved to Trash. You can restore it for ${TRASH_DAYS} days.`,
          });
        }
        if (b.edit) {
          const current = books.external.filter((e) => e.id === id)[0];
          if (!current) return json(404, { error: 'No external report with that code.' });
          const name = String(b.title || current.title || id).trim() || current.title || id;
          setExternal(books.external.map((e) => (e.id === id ? Object.assign({}, e, { title: name, note: String(b.note || '') }) : e)));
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
      });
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
        const r = (ctx.REPORTS || []).find((x) => x.id === id);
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

    // Admin adds / renames / deletes a kind. Nobody else: kind labels show on everyone's list,
    // so it is a shared matter, not one person's customization.
    if (req.method === 'POST' && p === '/_kinds') {
      if (!ctx.isAdmin(user)) { json(403, { error: 'Only admins can edit the kind list.' }); return true; }
      readBody(req).then((b) => {
        if (!b) { json(400, { error: 'Invalid body.' }); return; }
        const name = String(b.ten || '').trim();
        const kindId = String(b.id || b.ch || '').trim() || kindSlug(name);
        if (!name) {
          if (DEFAULT_KINDS[kindId]) { json(422, { error: `Kind “${DEFAULT_KINDS[kindId]}” ships with the app and cannot be deleted.` }); return; }
          const inUse = useCount(kindId);
          if (inUse.length && !b.cuXoa) {
            json(409, { error: `${inUse.length} report(s) use this kind (${inUse.slice(0, 6).join(', ')}). `
              + 'Deleting the kind removes it from these reports. Codes and links do not change.', dang: inUse });
            return;
          }
        }
        const problem = setKind(kindId, name);
        if (problem) { json(422, { error: problem }); return; }
        if (ctx.store && ctx.store.putBook) {
          try { ctx.store.putBook('kinds.json', books.kindBook); ctx.store.putBook('tags.json', books.kindOfBook); } catch (e) { /* ignore */ }
        }
        console.log(`[cockpit] ${user.email} ${name ? `set kind ${kindId} = ${name}` : `deleted kind ${kindId}`}`);
        json(200, { ok: true, loai: books.kindBook, message: name ? `Kind “${name}” saved.` : 'Kind deleted.' });
      }).catch((e) => json(500, { error: String((e && e.message) || e) }));
      return true;
    }

    // Tag a report. Does NOT touch the display code or the technical key.
    if (req.method === 'POST' && p === '/_tag') {
      readBody(req).then((b) => {
        if (!b) { json(400, { error: 'Invalid body.' }); return; }
        const id = String(b.id || '');
        if (!ctx.state[id]) { json(404, { error: 'No such report.' }); return; }
        if (!canEdit(user, baseIdOf(id))) { json(403, { error: 'You need edit access on this report.' }); return; }
        const problem = setReportKind(id, b.loai);
        if (problem) { json(422, { error: problem }); return; }
        if (ctx.store && ctx.store.putBook) { try { ctx.store.putBook('tags.json', books.kindOfBook); } catch (e) { /* ignore */ } }
        const name = books.kindBook[kindOfReport(id)] || '';
        ctx.note(id, `${user.email} set tag: ${name || '(tag removed)'}`);
        json(200, { ok: true, id, tag: kindOfReport(id), message: name ? `${codeOf(id)} → ${name}.` : `${codeOf(id)}: kind removed.` });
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
        json(200, { id, ky: period, model: null, coKy: [], note: 'This report uses row-level security: the data model is shown only to people who can see all data.' });
        return true;
      }
      json(200, { id, ky: period, model: modelOf(id, period), coKy: modelPeriods(id) });
      return true;
    }

    return false;
  };
};
