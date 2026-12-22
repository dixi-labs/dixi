'use strict';
// server-routes/store.js — for admins: the log of served reports, reading the external store again.
const fs = require('fs');
const path = require('path');
const cockpit = require('../cockpit.js');
const dbx = require('../dbx.js');

module.exports = (server) => {
  const {
    WORK, REPORTS, vnStamp, state, newState, note, addReportFromStore, BOOT_AT, isAdminUser,
  } = server;

  // Report serving log — the numbers for deciding "turn on compression" or "ask for more CPU".
  function requestLog({ user, send }) {
    if (!isAdminUser(user)) return send(403, 'application/json', JSON.stringify({ error: 'No access.' }));
    const openLog = cockpit.openLog();
    const serve = openLog.dong;
    const servedBy = (f) => serve.filter(f);
    const avgMs = (f) => { const a = servedBy(f); return a.length ? Math.round(a.reduce((n, x) => n + x.msXong, 0) / a.length) : null; };
    const mb = (f) => { const a = servedBy(f); return a.length ? Math.round(a.reduce((n, x) => n + x.bytes, 0) / a.length / 1048576 * 10) / 10 : null; };
    const isGzip = (x) => x.status === 200 && x.encoding === 'gzip';
    const isRaw = (x) => x.status === 200 && x.encoding === 'plain';
    const notModified = (x) => x.status === 304;
    return send(200, 'application/json', JSON.stringify({
      bootLuc: vnStamp(BOOT_AT),
      uptimePhut: Math.round((Date.now() - BOOT_AT) / 60000),
      tongLuot: openLog.tong,
      dangGiu: serve.length,
      theoNgay: openLog.ngay,
      truoc: openLog.truoc,                      // 24 opens before 03.12 10:55, read by hand from a screenshot
      dung: cockpit.buildLog(),           // BUILD history (builds.json book), the latest 400 builds
      trungBinh: {
        gzip: { soLuot: servedBy(isGzip).length, msXong: avgMs(isGzip), mbTrungBinh: mb(isGzip) },
        tho: { soLuot: servedBy(isRaw).length, msXong: avgMs(isRaw), mbTrungBinh: mb(isRaw) },
        ba04: { soLuot: servedBy(notModified).length, msXong: avgMs(notModified) },
      },
      dong: serve.slice().reverse(),
    }, null, 1));
  }


  // Sync from the external store WHILE RUNNING. The books used to be read only at startup,
  // so anyone pushing a report straight to the store had to wait for the next deployment to see it.
  function syncStore({ user, send }) {
    if (!isAdminUser(user)) return send(403, 'application/json', JSON.stringify({ error: 'No access.' }));
    if (!dbx.enabled()) return send(422, 'application/json', JSON.stringify({ error: 'The external store is turned off.' }));
    (async () => {
      const added = [], updated = [];
      const books = {};
      for (const title of cockpit.BOOKS) {
        const b = await dbx.getBook(title);
        if (b) books[title] = b;
      }
      cockpit.applyBooks(books);
      for (const e of cockpit.externalList()) {
        if (state[e.id]) continue;
        REPORTS.push({ id: e.id, title: e.title, external: true });
        state[e.id] = newState();
        fs.mkdirSync(path.join(WORK, e.id), { recursive: true });
        added.push(e.id);
      }
      for (const e of cockpit.reportsBookList()) { if (await addReportFromStore(e)) added.push(e.id); }
      for (const r of REPORTS) {
        if (r.preview) continue;
        const countBefore = cockpit.listPeriods(r.id).length;
        await dbx.restore(r.id, path.join(WORK, r.id, 'periods'), cockpit.MAX_PERIODS);
        if (cockpit.listPeriods(r.id).length <= countBefore) continue;
        updated.push(r.id);
        const st = await dbx.getState(r.id);
        if (st) {
          Object.assign(state[r.id], {
            phase: 'san-sang', activePeriod: st.activePeriod, builtAt: st.builtAt, builtFor: st.builtFor,
            bytes: st.bytes, buildSec: st.buildSec, dataMb: st.dataMb, builtPeakMb: st.builtPeakMb,
          });
        }
        note(r.id, `${user.email} synced from the store: new periods added`);
      }
      const upper = (a) => a.map((x) => String(x).toUpperCase()).join(', ');
      send(200, 'application/json', JSON.stringify({
        ok: true, them: added, capNhat: updated,
        message: (added.length || updated.length)
          ? `Synced${added.length ? ' · added ' + upper(added) : ''}${updated.length ? ' · fetched new builds for ' + upper(updated) : ''}.`
          : 'No changes in the external store.',
      }));
    })().catch((e) => send(500, 'application/json', JSON.stringify({ error: String((e && e.message) || e) })));
    return;
  }

  return { requestLog, syncStore };
};
