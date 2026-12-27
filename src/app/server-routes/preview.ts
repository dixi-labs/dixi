// server-routes/preview.ts — previews: upload a package through the API, discard a preview.

import type { Dict } from '../types/core.js';
import zlib = require('node:zlib');
import fs = require('node:fs');
import path = require('node:path');
import cockpit = require('../cockpit.js');

export = (server: Dict) => {
  const {
    WORK, REPORTS, RENAMES, previewId, state, findReport, userIsAdmin,
  } = server;

  // /_preview: a package sent to the API, tried out before anybody publishes it.
  function uploadPreview({ req, url, user, send }: Dict) {
    const isAdmin = userIsAdmin(user);
    if (!isAdmin) return send(403, 'application/json', JSON.stringify({ error: 'You do not have permission to upload a preview.' }));
    // Existing id → a new package for that report. Unknown id → the package of a NEW report, test-built
    // first and only made official when Activate is pressed (same as the browser path).
    const rawId = String(url.searchParams.get('id') || '').toLowerCase();
    const base = findReport(rawId);
    if (base && base.preview) return send(404, 'application/json', JSON.stringify({ error: 'Cannot build a preview of a preview.' }));
    if (!base && !/^[a-z0-9][a-z0-9-]{0,38}$/.test(rawId)) {
      return send(422, 'application/json', JSON.stringify({ error: 'Report code: lowercase letters, digits and hyphens only.' }));
    }
    const chunks: any = []; let n = 0; let tooBig = false;
    req.on('data', (c: any) => { n += c.length; if (n > 40 * 1024 * 1024) { tooBig = true; req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (tooBig) return;
      let body;
      try {
        let buf = Buffer.concat(chunks);
        // The sender may gzip a large body (the gateway to the pod limits it to 1 MB); a 40 MB decompression cap guards against zip bombs.
        if (String(req.headers['content-encoding'] || '').toLowerCase() === 'gzip') buf = zlib.gunzipSync(buf, { maxOutputLength: 40 * 1024 * 1024 });
        body = JSON.parse(buf.toString('utf8'));
      } catch { return send(400, 'application/json', JSON.stringify({ error: 'Body is not JSON (or decompression failed / over 40 MB).' })); }
      const pid = previewId(rawId);
      if (state[pid] && ['dang-dung', 'cho-dung'].includes(state[pid].phase)) return send(409, 'application/json', JSON.stringify({ error: 'The preview is still running. Upload again when it finishes.' }));
      // Same fence, same bookkeeping as the browser path.
      let result: Dict;
      try { result = cockpit.receivePackage(rawId, body.files, { by: user.email, title: base ? base.title : '', note: String(body.note || 'uploaded via API') }); }
      catch (e) { return send(e.status || 500, 'application/json', JSON.stringify({ error: e.message })); }
      if (result.error) return send(422, 'application/json', JSON.stringify({ error: result.error }));
      return send(200, 'application/json', JSON.stringify({
        ok: true, id: rawId, report: result.preview, preview: result.preview, version: result.version,
        files: result.files, moi: !base, renamed: Object.keys(RENAMES), path: `r/${result.preview}`,
        message: `Received ${result.files} files for ${rawId.toUpperCase()}`
          + `${base ? '' : ' (new report)'}. The preview is running at r/${result.preview}.`
          + ' Review it, then publish it in Dixi.',
      }));
    });
    return;
  }

  // /_preview_discard: drop a preview that nobody will publish.
  function discardPreview({ url, user, send }: Dict) {
    const baseId = String(url.searchParams.get('id') || ''), pid = previewId(baseId);
    if (!cockpit.mayDiscard(user, baseId)) return send(403, 'application/json', JSON.stringify({ error: 'Only the person who sent this draft or an admin can discard it.' }));
    const i = REPORTS.findIndex((r: Dict) => r.id === pid && r.preview);
    if (i < 0) return send(404, 'application/json', JSON.stringify({ error: 'This report has no preview.' }));
    if (['dang-dung', 'cho-dung'].includes(state[pid].phase)) return send(409, 'application/json', JSON.stringify({ error: 'The preview is still running. Discard it when it finishes.' }));
    try { cockpit.dropPending(baseId); } catch (e) { return send(e.status || 500, 'application/json', JSON.stringify({ error: e.message })); }
    REPORTS.splice(i, 1); delete state[pid];
    fs.rmSync(path.join(WORK, pid), { recursive: true, force: true });
    console.log(`[${pid}] ${user.email} discarded the preview`);
    return send(200, 'application/json', JSON.stringify({ ok: true, discarded: pid }));
  }

  return { uploadPreview, discardPreview };
};
