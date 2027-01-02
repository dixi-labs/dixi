// cockpit-api/access.ts — who may open a report: owner, grants, the public switch, «Check access».
// /_owner · /_grants · /_acl · /_acl_export · /_nhu · /_access_rows · /_access_history
const extensions = require('../extensions.js');
import type { Grant } from '../types/access.js';
import type { Dict, User } from '../types/core.js';
import { mail, readBody, failed } from '../lib/http-util.js';
import { books, ctx, EMAIL_RE } from '../cockpit-core/books.js';
import {
  outsiderIn, ORG_, DOMAIN_TEN, grantsOf, isExpired, accessOf, canOwn, ownersOf, setGrants, grantsMarkOf, setAcl, hasVisited, DOMAIN_OK_RE,
} from '../cockpit-core/access.js';
import { refusal } from '../cockpit-core/limits.js';
import { history } from '../cockpit-core/access-log.js';

export = () => {
  /** Does this list leave anyone able to view — besides admins. Expired rows
   *  do not count: they let nobody in tomorrow. */
  function anyViewerLeft(ds: any) {
    return (ds || []).some((g: Dict) => g && ['all', 'nguoi', 'nhom'].includes(g.kieu)
      && !(g.den && String(g.den) < ctx.vnDate()));
  }

  /** Every report must keep at least one person who can manage it — otherwise nobody can edit access
   *  anymore. Expired rows do not count: counting them would orphan the report exactly on the expiry date. */
  function anyOwnerLeft(ds: any) {
    return (ds || []).some((g: Grant) => g.vai === 'chu' && (g.kieu === 'nguoi' || g.kieu === 'nhom') && !isExpired(g));
  }

  const ownedBy = (user: User) => new Set<string>(ctx.REPORTS.filter((r: Dict) => !r.preview && canOwn(user, r.id)).map((r: Dict) => r.id));

  /** View as another person: you can only inspect reports YOU manage, so nobody can
   *  use this box to probe what other people can open outside their own scope. */
  function viewAs(user: User, email: string) {
    const e = mail(email);
    const isAdmin = !!ctx.isAdmin({ email: e });
    const out: any[] = [];
    for (const r of ctx.REPORTS) {
      if (r.preview || !canOwn(user, r.id)) continue;
      const g = isAdmin ? { vai: 'admin', nguon: [{ qua: 'is an admin', vai: 'chu', den: '', het: false }] } : accessOf(e, r.id);
      const entry: Dict = { id: r.id, title: r.title, vai: g.vai, nguon: g.nguon };
      // Row-level security: which rows that person gets (null = all data), and the rules that give it.
      if (ctx.rls && ctx.rls.isOn(r.id)) {
        const sc = g.vai ? ctx.rls.scopeFor({ email: e }, r.id) : [];
        entry.rls = { scope: sc, text: ctx.rls.scopeText(sc, r.id), none: ctx.rls.isEmpty(sc), rules: ctx.rls.explain(e, r.id) };
      }
      out.push(entry);
    }
    return { email: e, laAdmin: isAdmin, daVao: hasVisited(e), reports: out };
  }

  return ({ req, res, url, user, admin, json, p }: Dict) => {
    // Set the report owner in ONE step. Still goes through setGrants, so every constraint of the access
    // table stays; unlike the access screen, it does not require resending the whole list.
    if (req.method === 'POST' && p === '/_owner') {
      readBody(req).then((b) => {
        if (!b) { json(400, { error: 'Invalid body.' }); return; }
        const id = String(b.id || '');
        const em = mail(b.email || '');
        if (!ctx.state[id]) { json(404, { error: 'No such report.' }); return; }
        if (!canOwn(user, id)) { json(403, { error: 'Only the report owner or an admin can set the owner.' }); return; }
        if (!EMAIL_RE.test(em) || !DOMAIN_OK_RE.test(em)) { json(422, { error: `A valid email at ${DOMAIN_TEN} is required.` }); return; }
        const ownerRefusal = refusal('beforeGrantEdit', { reportId: id, user: user.email, emails: [em], domainRule: false });
        if (ownerRefusal) { json(402, { error: ownerRefusal }); return; }
        // If this person already has another role (view/edit), PROMOTE them to owner rather than adding a second row.
        const ds = grantsOf(id).map((g) => Object.assign({}, g))
          .filter((g) => !(g.kieu === 'nguoi' && g.id === em));
        ds.push({ kieu: 'nguoi', id: em, vai: 'chu', den: '' });
        setGrants(id, ds, user.email);
        ctx.note(id, `${user.email} made ${em} the report owner`);
        json(200, { ok: true, id, chu: ownersOf(id), message: `${em.split('@')[0]} is now the owner of report ${String(id).toUpperCase()}.` });
      }).catch((e) => json(500, { error: String((e && e.message) || e) }));
      return true;
    }

    // Grant access to a report.
    if (req.method === 'POST' && p === '/_grants') {
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || '');
        if (!ctx.state[id]) return json(404, { error: 'No such report.' });
        if (!canOwn(user, id)) return json(403, { error: 'Only the report owner can change access.' });
        const ds = Array.isArray(b.ds) ? b.ds : [];
        // Two windows editing at once: whoever saves last wipes the first one's changes, and nobody
        // knows. Make the browser send back the signature it read on open; reject on mismatch.
        const grantsMark = grantsMarkOf(id);
        if (String(b.v || '') !== grantsMark) {
          return json(409, {
            error: 'Access to this report was changed by another user. Reload the page and try again.',
            v: grantsMark,
          });
        }
        const outside = outsiderIn(id, ds);
        if (outside) return json(422, { error: `${outside} is not an address at ${DOMAIN_TEN}. An admin sets the allowed domains (DIXI_EMAIL_DOMAINS).` });
        // The most important gate: a save that makes the report dark for everyone must be
        // confirmed by a person. On 19.11.2026 two reports lost view access for 12 minutes because a save
        // sent an empty list and nobody was asked a single question.
        if (!anyViewerLeft(ds) && !b.xacNhanToi) {
          return json(422, {
            error: 'After saving, only admins can open this report. Confirm to continue.',
            canXacNhan: true,
          });
        }
        // An expiry already past grants access that is dead on arrival — almost always a mistyped year.
        const expired = ds.filter((g: Dict) => g && g.den && String(g.den) < ctx.vnDate());
        if (expired.length) {
          return json(422, { error: `Expiry date ${expired[0].den} is in the past. Select today or a later date.` });
        }
        // Do not let anyone cut off their own way to edit access. Admins can always get in.
        if (!admin && !anyOwnerLeft(ds)) {
          return json(422, { error: 'At least one report owner is required.' });
        }
        // Extensions (beforeGrantEdit): the people — and whether an email-domain rule — this save would give edit rights.
        if (extensions.has('beforeGrantEdit')) {
          const newEditors: string[] = []; let byDomainRule = false;
          for (const g of ds) {
            if (!g || !['sua', 'chu'].includes(g.vai) || (g.den && String(g.den) < ctx.vnDate())) continue;
            if (g.kieu === 'nguoi') newEditors.push(mail(g.id));
            else if (g.kieu === 'nhom' && books.groupBook[g.id]) {
              if (books.groupBook[g.id].loai === 'quyTac') byDomainRule = true;
              else (books.groupBook[g.id].emails || []).forEach((e: any) => newEditors.push(mail(e)));
            } else if (g.kieu === 'all') byDomainRule = true;
          }
          const editRefusal = refusal('beforeGrantEdit', { reportId: id, user: user.email, emails: [...new Set(newEditors)], domainRule: byDomainRule });
          if (editRefusal) return json(402, { error: editRefusal });
        }
        const out = setGrants(id, ds, user.email);
        const isPublic = out.some((g: Dict) => g.kieu === 'all');
        ctx.note(id, `${user.email} changed access: ${out.length} entries${isPublic ? ', public inside ' + ORG_() : ', private'}`);
        json(200, { ok: true, id, ds: out, v: grantsMarkOf(id), message: 'Access saved.' });
      }).catch((e) => json(500, { error: `Saving access failed: ${(e && e.message) || e}` }));
      return true;
    }

    if (req.method === 'POST' && p === '/_acl') {
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const id = String(b.id || '');
        if (!ctx.state[id]) return json(404, { error: 'No such report.' });
        if (!canOwn(user, id)) return json(403, { error: 'Only the report owner can do this.' });
        // Same rule as /_grants: no route may silently turn off view access to a whole
        // report. No button calls this route anymore, but it is still alive.
        const newViewers = Array.isArray(b.viewers) ? b.viewers : [];
        const outside = outsiderIn(id, newViewers.map((e: any) => ({ kieu: 'nguoi', id: e })));
        if (outside) return json(422, { error: `${outside} is not an address at ${DOMAIN_TEN}.` });
        if (!b.public && !newViewers.length && !grantsOf(id).some((g) => g.vai !== 'xem') && !b.xacNhanToi) {
          return json(422, {
            error: 'After saving, only admins can open this report. Confirm to continue.',
            canXacNhan: true,
          });
        }
        const next = setAcl(id, { public: b.public, viewers: newViewers }, user.email);
        ctx.note(id, `${user.email} changed view access: ${next.public ? 'public inside ' + ORG_() : `${next.viewers.length} people`}`);
        json(200, Object.assign({ ok: true }, next, { ephemeral: books.EPHEMERAL }));
      }).catch(failed(json));
      return true;
    }

    if (req.method === 'GET' && p === '/_acl_export') {
      if (!admin) { json(403, { error: 'No access.' }); return true; }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': 'attachment; filename="acl.json"' });
      res.end(JSON.stringify(books.acl, null, 1));
      return true;
    }

    // View as another person — check before sending them a link.
    if (req.method === 'GET' && p === '/_nhu') {
      const em = String(url.searchParams.get('email') || '').trim().toLowerCase();
      if (em.length > 254 || !EMAIL_RE.test(em)) { json(422, { error: 'Enter an email address.' }); return true; }
      const out = viewAs(user, em);
      // If you manage no report you cannot inspect anyone — say so plainly instead of returning an empty table.
      if (!out.reports.length) { json(403, { error: 'Only report owners and admins can check the access of other people.' }); return true; }
      json(200, Object.assign({ ok: true }, out));
      return true;
    }

    // Access → Reports: which reports limit rows, and who would open one and see nothing. An owner gets this for the reports they own.
    if (req.method === 'GET' && p === '/_access_rows') {
      const own = ownedBy(user);
      if (!admin && !own.size) { json(403, { error: 'Only report owners and admins can see this.' }); return true; }
      json(200, { reports: ctx.rls ? ctx.rls.audit((id: string) => own.has(id)) : [] });
      return true;
    }
    // Who changed what, newest first. An owner: the access and the links of the reports they own.
    if (req.method === 'GET' && p === '/_access_history') {
      const own = ownedBy(user);
      if (!admin && !own.size) { json(403, { error: 'Only report owners and admins can see this.' }); return true; }
      const kind = String(url.searchParams.get('kind') || '');
      json(200, history({ mine: admin ? null : own, kind: ['access', 'link', 'group', 'admin', 'row'].includes(kind) ? kind : '', before: Number(url.searchParams.get('before')) || 0 }));
      return true;
    }

    return false;
  };
};
