// cockpit-api/workspaces.ts — workspaces: several reports behind one address, with a menu on the left.
// /_sets

import type { Dict } from '../types/core.js';
import { readBody } from '../lib/http-util.js';
import { books, ctx, writeJson, setsFile } from '../cockpit-core/books.js';

export = () => {
  return ({ req, user, admin, json, p }: Dict) => {
    if (req.method === 'POST' && p === '/_sets') {
      if (!admin) { json(403, { error: 'Only admins can manage workspaces.' }); return true; }
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const bid = String(b.id || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
        if (!bid) return json(422, { error: 'Workspace code: lowercase letters, digits and hyphens only.' });
        if (b.xoa) {
          if (!books.bos[bid]) return json(404, { error: 'No such workspace.' });
          const name = books.bos[bid].ten;
          delete books.bos[bid];
          writeJson(setsFile(), books.bos);
          return json(200, { ok: true, message: `Workspace “${name}” deleted.` });
        }
        // Accept only codes that EXIST and are not previews: a preview lives with the pod;
        // put it in a set and the next day the menu points into the void and nobody understands why.
        // Each report sits in only ONE group: in two places the menu shows two identical
        // rows and viewers think they are two different reports.
        const accepted: string[] = []; const skippedText: any[] = [];
        const cleanItems = (arr: any) => {
          const out: any[] = [];
          for (const x of (Array.isArray(arr) ? arr : [])) {
            if (accepted.length >= 60) break;
            const rid = String(x || '').toLowerCase();
            if (!rid) continue;
            if (!ctx.state[rid] || /-preview$/.test(rid)) { skippedText.push(rid); continue; }
            if (accepted.indexOf(rid) >= 0) continue;            // already in an earlier group, do not take it twice
            accepted.push(rid); out.push(rid);
          }
          return out;
        };
        // No `nhom` sent = treat as one unnamed group — old clients and old sets can still save.
        const wanted = Array.isArray(b.nhom) && b.nhom.length ? b.nhom : [{ ten: '', items: b.items }];
        const groups = wanted.slice(0, 20)
          .map((g: Dict) => ({ ten: String((g && g.ten) || '').trim().slice(0, 60), items: cleanItems(g && g.items) }))
          .filter((g: Dict) => g.items.length);
        books.bos[bid] = {
          ten: String(b.ten || bid).trim().slice(0, 80),
          moTa: String(b.moTa || '').trim().slice(0, 200),
          nhom: groups,
          by: user.email, at: (books.bos[bid] && books.bos[bid].at) || Date.now(),
        };
        writeJson(setsFile(), books.bos);
        json(200, {
          ok: true, id: bid, so: accepted.length,
          message: `Workspace “${books.bos[bid].ten}” saved with ${accepted.length} report(s)`
            + (groups.length > 1 ? ` in ${groups.length} groups.` : '.')
            + (skippedText.length ? ` Skipped ${skippedText.length} unknown code(s).` : ''),
        });
      }).catch((e) => json(500, { error: `Saving the workspace failed: ${(e && e.message) || e}` }));
      return true;
    }

    return false;
  };
};
