// cockpit-api/people.ts — people: own profile, the People screen, groups, admins.
// /_profile · /_people · /_people_give · /_people_revoke · /_groups · /_admins

import type { Dict } from '../types/core.js';
import { mail, readBody, failed } from '../lib/http-util.js';
import { logAccess, logGroup } from '../cockpit-core/access-log.js';
import { refusal } from '../cockpit-core/limits.js';
import { books, ctx, EMAIL_RE, writeJson, profilesFile, groupsFile, addedAdminsFile } from '../cockpit-core/books.js';
import { cleanName, codeOf } from '../cockpit-core/labels.js';
import {
  EXAMPLE_DOMAIN, DOMAIN_TEN, START_PAGES, inGroup, grantsOf, isExpired, LEVEL_OF, setGrants, DOMAIN_OK_RE,
} from '../cockpit-core/access.js';

export = () => {
  /** Split a pasted batch of emails: returns a clean list plus skipped and duplicate counts, so the
   *  screen can say «valid 6 · skipped 1 · duplicate 0» instead of silently swallowing bad lines. */
  function parseEmails(raw: any) {
    const parts = String(raw || '').split(/[\s,;]+/).filter(Boolean);
    const ok: any[] = []; const dropped: any[] = []; let duplicates = 0;
    const seen = new Set<any>();
    for (const x of parts) {
      const e = mail(x);
      if (!EMAIL_RE.test(e) || !DOMAIN_OK_RE.test(e)) { dropped.push(x.slice(0, 60)); continue; }
      if (seen.has(e)) { duplicates++; continue; }
      seen.add(e); ok.push(e);
    }
    return { ok: ok.slice(0, 2000), bo: dropped.slice(0, 20), trung: duplicates };
  }

  return ({ req, user, admin, json, p }: Dict) => {
    // The CALLER's own profile — there is no email parameter, so nobody can edit someone else's profile.
    if (req.method === 'POST' && p === '/_profile') {
      if (ctx.isGuest && ctx.isGuest(user)) { json(403, { error: 'Guests have no account to update.' }); return true; }
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const e = mail(user.email);
        const name = cleanName(b.name).replace(/\s+/g, ' ').slice(0, 60);
        const start = START_PAGES.includes(b.start) ? b.start : '';
        if (!name && !start) delete books.profiles[e]; else books.profiles[e] = { name, start, luc: Date.now() };
        writeJson(profilesFile(), books.profiles);
        json(200, { ok: true, profile: books.profiles[e] || {}, message: 'Account saved.' });
      }).catch(failed(json));
      return true;
    }

    // People (menu Sharing → People, 14.12.2026): one row per person Dixi knows — signed in at least once,
    // granted access by name, or admin — with what they can open. Person-centric view of the same grants that
    // The panel of a person explains. Admins only. The guest account of the public page is left out.
    if (req.method === 'GET' && p === '/_people') {
      if (!admin) { json(403, { error: 'Only admins can view people.' }); return true; }
      const ai = new Set(Object.keys(books.visits));
      Object.keys(books.grantBook).forEach((id) => (books.grantBook[id] || []).forEach((g: Dict) => { if (g.kieu === 'nguoi' && g.id) ai.add(mail(g.id)); }));
      (ctx.ADMINS || []).forEach((e: any) => ai.add(mail(e)));
      books.addedAdmins.forEach((e: any) => ai.add(mail(e)));
      // Members of list groups too: someone who only gets access through a group must still be findable (and revocable).
      Object.keys(books.groupBook).forEach((gid) => (books.groupBook[gid].emails || []).forEach((e: any) => ai.add(mail(e))));
      const reports = ctx.REPORTS.filter((r: Dict) => !r.preview);
      const people = [...ai].filter((e) => e && e.includes('@') && !(ctx.isGuest && ctx.isGuest({ email: e })));
      const today = ctx.vnDate();
      const in14Days = new Date(Date.parse(today + 'T00:00:00Z') + 14 * 86400000).toISOString().slice(0, 10);
      // One walk over the grants of every report, handing each row to the people it reaches. The same rule as accessOf (the
      // highest role that has not expired), without asking it for every person × every report.
      const tally = new Map(people.map((e) => [e, { xem: 0, sua: 0, chu: 0, personal: 0, soon: 0 }])), members: Dict = {};
      const membersOf = (gid: string | number) => members[gid] || (members[gid] = people.filter((e) => inGroup(books.groupBook[gid], e)));
      for (const r of reports) {
        const best = new Map(), give = (e: string, n: number) => { if (n > (best.get(e) || 0)) best.set(e, n); };
        for (const g of grantsOf(r.id)) {
          const n = LEVEL_OF[g.vai] || 0;
          if (!n || isExpired(g)) continue;
          if (g.kieu === 'nguoi') give(mail(g.id), n);
          else (g.kieu === 'all' ? people : g.kieu === 'nhom' ? membersOf(g.id) : []).forEach((e: any) => give(e, n));
        }
        best.forEach((n, e) => { const c = tally.get(e); if (c) c[n === 3 ? 'chu' : n === 2 ? 'sua' : 'xem']++; });
        // Grants made to a person by name (not through a group) — what «Revoke» removes — and the ones ending soon.
        for (const g of books.grantBook[r.id] || []) {
          const c = g.kieu === 'nguoi' && !(g.den && g.den < today) ? tally.get(mail(g.id)) : null;
          if (c) { c.personal++; if (g.den && g.den <= in14Days) c.soon++; }
        }
      }
      const out = people.map((e) => {
        const isAdmin = (ctx.ADMINS || []).map(mail).includes(e) || books.addedAdmins.map(mail).includes(e);
        const counts = tally.get(e);
        const groupIdsOf = Object.keys(books.groupBook).filter((gid) => inGroup(books.groupBook[gid], e)).map((gid) => books.groupBook[gid].ten || gid);
        const seen = books.visits[e] || null;
        return { email: e, name: (seen && seen.ten) || '', admin: isAdmin, adminFixed: (ctx.ADMINS || []).map(mail).includes(e),
          direct: counts!.personal, expiring: counts!.soon,
          listGroups: Object.keys(books.groupBook).filter((gid) => books.groupBook[gid].loai !== 'quyTac' && inGroup(books.groupBook[gid], e)).map((gid) => ({ id: gid, ten: books.groupBook[gid].ten || gid })),
          view: isAdmin ? reports.length : counts!.xem + counts!.sua + counts!.chu, edit: isAdmin ? reports.length : counts!.sua + counts!.chu, own: isAdmin ? 0 : counts!.chu,
          groups: groupIdsOf, lastSeen: seen ? seen.ngay : '' };
      }).sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)) || a.email.localeCompare(b.email));
      json(200, { people: out, reports: reports.length, today });
      return true;
    }

    // «Give access»: some people, on several reports and groups at once. It writes what the Sharing tab, Groups and the admin list write.
    // Everything is checked before anything is saved, so a mistake in one line never leaves half of it done.
    if (req.method === 'POST' && p === '/_people_give') {
      if (!admin) { json(403, { error: 'Only admins can give access here.' }); return true; }
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const typed = String(b.emails || '').split(/[\s,;]+/).filter(Boolean), emails = [...new Set(typed.map(mail))];
        if (!emails.length) return json(422, { error: 'Enter an email address.' });
        if (emails.length > 200) return json(422, { error: 'At most 200 people at once.' });
        const wrong = emails.find((e) => !EMAIL_RE.test(e) || !DOMAIN_OK_RE.test(e));
        if (wrong) return json(422, { error: `${wrong.slice(0, 80)} is not an email address at ${DOMAIN_TEN}.` });
        const ids = [...new Set((Array.isArray(b.reports) ? b.reports : []).map(String))] as string[], gids = [...new Set((Array.isArray(b.groups) ? b.groups : []).map(String))] as string[];
        if (!ids.length && !gids.length && b.admin !== true) return json(422, { error: 'Choose a report, a group or admin.' });
        if (ids.some((id) => !ctx.REPORTS.some((r: Dict) => r.id === id && !r.preview))) return json(404, { error: 'No such report.' });
        if (gids.some((gid) => !Object.hasOwn(books.groupBook, gid) || books.groupBook[gid].loai === 'quyTac')) return json(422, { error: 'People cannot be added to this group.' });
        const role = b.role || 'xem', until = String(b.until || '');
        if (!Object.hasOwn(LEVEL_OF, role)) return json(422, { error: 'Choose a role.' });
        if (until && (!/^\d{4}-\d{2}-\d{2}$/.test(until) || until < ctx.vnDate())) return json(422, { error: 'The end date must be today or later.' });
        // Extensions (beforeGrantEdit), as on the Sharing tab: the reports these people could edit afterwards, also through a group.
        const edits = ctx.REPORTS.filter((r: Dict) => !r.preview && ((role !== 'xem' && ids.includes(r.id)) || grantsOf(r.id).some((g) => g.kieu === 'nhom' && gids.includes(g.id) && g.vai !== 'xem' && !isExpired(g))));
        for (const r of edits) { const no = refusal('beforeGrantEdit', { reportId: r.id, user: user.email, emails, domainRule: false }); if (no) return json(402, { error: no }); }
        const fresh = b.admin === true ? emails.filter((e) => !ctx.isAdmin({ email: e })) : [];
        if (books.addedAdmins.length + fresh.length > 50) return json(422, { error: 'At most 50 admins can be added in Dixi.' });
        let kept = 0; const lists: Dict[] = [], teams: Dict[] = [];
        for (const id of ids) {
          const ds = grantsOf(id).map((g) => Object.assign({}, g)); let any = false;
          for (const e of emails) {
            const g = ds.find((x) => x.kieu === 'nguoi' && mail(x.id) === e);
            // Giving never takes away: a higher role stays, and so does the same role that lasts longer.
            if (g && !isExpired(g) && (LEVEL_OF[g.vai] > LEVEL_OF[role] || (g.vai === role && (!g.den || (!!until && g.den >= until))))) { kept++; continue; }
            if (g) Object.assign(g, { vai: role, den: until }); else ds.push({ kieu: 'nguoi', id: e, vai: role, den: until });
            any = true;
          }
          if (ds.length > 200) return json(422, { error: `${codeOf(id) || id} can be shared with at most 200 people and groups. Put these people in a group and share it with the group.` });
          if (any) lists.push({ id, ds });
        }
        for (const gid of gids) {
          const g = books.groupBook[gid], all = (g.emails || []).concat(emails.filter((e) => !inGroup(g, e))); if (all.length === (g.emails || []).length) continue;
          if (all.length > 2000) return json(422, { error: `The group ${g.ten || gid} can have at most 2,000 members.` });
          teams.push({ gid, was: g, next: Object.assign({}, g, { emails: all, by: user.email }) });
        }
        for (const { id, ds } of lists) { setGrants(id, ds, user.email); ctx.note(id, `${user.email} gave access to ${emails.length === 1 ? emails[0] : emails.length + ' people'} (People page)`); }
        for (const { gid, next } of teams) books.groupBook[gid] = next;
        if (teams.length) { writeJson(groupsFile(), books.groupBook); teams.forEach((x) => logGroup(x.was, x.next, user.email)); }
        if (fresh.length) { books.addedAdmins = books.addedAdmins.concat(fresh); writeJson(addedAdminsFile(), books.addedAdmins); fresh.forEach((e) => logAccess(user.email, 'admin', `made ${e} an admin`)); }
        json(200, { ok: true, kept, message: 'Access saved.' + (kept ? ' Access that was already higher or longer is unchanged.' : '') });
      }).catch((e) => json(500, { error: String((e && e.message) || e) }));
      return true;
    }

    // People → «Revoke access»: removes every grant made to this person BY NAME, on every report, and optionally takes them
    // out of groups with a member list. Access through a domain group or «Everyone» cannot be removed here — the screen says so.
    // A report where this person is the ONLY owner is skipped: a report must never be left without an owner.
    if (req.method === 'POST' && p === '/_people_revoke') {
      if (!admin) { json(403, { error: 'Only admins can revoke access.' }); return true; }
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const em = mail(b.email);
        if (!EMAIL_RE.test(em)) return json(422, { error: 'Enter an email address.' });
        if (mail(user.email) === em) return json(422, { error: 'You cannot revoke your own access here.' });
        const go: any[] = [], keep: any[] = [];
        for (const r of ctx.REPORTS) {
          if (r.preview) continue;
          const ds = grantsOf(r.id);
          if (!ds.some((g) => g.kieu === 'nguoi' && mail(g.id) === em)) continue;
          const remaining = ds.filter((g) => !(g.kieu === 'nguoi' && mail(g.id) === em));
          const today = ctx.vnDate();
          const ownerLeft = remaining.some((g) => g.vai === 'chu' && g.kieu !== 'all' && !(g.den && g.den < today));
          const isOwner = ds.some((g) => g.kieu === 'nguoi' && mail(g.id) === em && g.vai === 'chu');
          if (isOwner && !ownerLeft) { keep.push(r.id); continue; }
          setGrants(r.id, remaining, user.email);
          ctx.note(r.id, `${user.email} revoked the access of ${em} (People page)`);
          go.push(r.id);
        }
        const droppedGroups: any[] = [];
        for (const gid of (Array.isArray(b.groups) ? b.groups : [])) {
          const g = books.groupBook[gid];
          if (!g || g.loai === 'quyTac' || !Array.isArray(g.emails)) continue;
          const before = g.emails.length;
          g.emails = g.emails.filter((x: any) => mail(x) !== em);
          if (g.emails.length !== before) { droppedGroups.push(g.ten || gid); logAccess(user.email, 'group', `changed the group ${g.ten || gid}: removed ${em}`); }
        }
        if (droppedGroups.length) writeJson(groupsFile(), books.groupBook);
        // Claude, ChatGPT and other AI apps of this person: they sign in with a token of their own, not through the sign-in page.
        const ai = ctx.revokeTokens ? ctx.revokeTokens(em, mail(user.email)) : 0;
        console.log(`[cockpit] ${user.email} revoked ${em}: ${go.length} report(s), ${droppedGroups.length} group(s), kept ${keep.length} (only owner)`);
        const parts: any[] = [];
        parts.push(go.length ? `Removed from ${go.length} report${go.length === 1 ? '' : 's'}` : 'No direct access to remove');
        if (droppedGroups.length) parts.push(`removed from group${droppedGroups.length === 1 ? '' : 's'} ${droppedGroups.join(', ')}`);
        if (ai) parts.push(`${ai} AI connection${ai === 1 ? '' : 's'} closed`);
        json(200, { ok: true, ai, removed: go, groups: droppedGroups, kept: keep.map((id) => codeOf(id) || id.toUpperCase()),
          message: parts.join('; ') + '.' + (keep.length ? ` Access to ${keep.map((id) => codeOf(id) || id.toUpperCase()).join(', ')} is unchanged because this person is the only owner. Assign another owner first.` : '') });
      }).catch((e) => json(500, { error: String((e && e.message) || e) }));
      return true;
    }

    // Viewer groups (admins only).
    if (req.method === 'POST' && p === '/_groups') {
      if (!admin) { json(403, { error: 'Only admins can manage groups.' }); return true; }
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const gid = String(b.id || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
        if (!gid) return json(422, { error: 'Group code: lowercase letters, digits and hyphens only.' });
        if (b.xoa) {
          if (!books.groupBook[gid]) return json(404, { error: 'No such group.' });
          const usedIn = ctx.REPORTS.filter((r: Dict) => grantsOf(r.id).some((x) => x.kieu === 'nhom' && x.id === gid)).map((r: Dict) => r.id);
          // Deleting a group that holds access silently cuts off a whole group of people — require removing it first.
          if (usedIn.length) {
            const memberCount = books.groupBook[gid].loai === 'quyTac'
              ? Object.keys(books.visits).filter((e) => inGroup(books.groupBook[gid], e)).length
              : (books.groupBook[gid].emails || []).length;
            return json(422, {
              error: `This group (${memberCount} ${memberCount === 1 ? 'person' : 'people'}) has access to ${usedIn.map((x: string) => x.toUpperCase()).join(', ')}. `
                + 'Remove it from those reports first.',
            });
          }
          const current = books.groupBook[gid];
          delete books.groupBook[gid];
          writeJson(groupsFile(), books.groupBook);
          logGroup(current, null, user.email);
          return json(200, { ok: true, message: `Deleted group “${current.ten}”.` });
        }
        const kind = b.loai === 'quyTac' ? 'quyTac' : 'tay';
        const domain = mail(b.duoi).replace(/^@/, '');
        // Only the organization's domain is accepted: a rule-based group declaring @gmail.com opens the door to
        // anyone with such an address, and it never shows up as a list of people for anyone to spot.
        if (kind === 'quyTac' && !DOMAIN_OK_RE.test('@' + domain)) {
          return json(422, { error: `The email domain must belong to ${DOMAIN_TEN}, e.g. ${EXAMPLE_DOMAIN}.` });
        }
        // Paste the whole list at once: split by newline, comma or semicolon.
        const parsed = parseEmails(b.emails);
        const emails = parsed.ok;
        const dropped = kind === 'tay' ? parsed.bo.length : 0, was = books.groupBook[gid] || null;
        books.groupBook[gid] = {
          ten: String(b.ten || gid).trim().slice(0, 80),
          moTa: String(b.moTa || '').trim().slice(0, 200),
          loai: kind, duoi: kind === 'quyTac' ? domain : '',
          emails: kind === 'tay' ? emails : [],
          by: user.email, at: (books.groupBook[gid] && books.groupBook[gid].at) || Date.now(),
        };
        writeJson(groupsFile(), books.groupBook);
        logGroup(was, books.groupBook[gid], user.email);
        json(200, {
          ok: true, id: gid,
          bo: parsed.bo, trung: parsed.trung, so: emails.length,
          message: kind === 'quyTac'
            ? `Group “${books.groupBook[gid].ten}” saved: all @${domain} addresses (${Object.keys(books.visits).filter((e) => inGroup(books.groupBook[gid], e)).length} signed in).`
            : `Group “${books.groupBook[gid].ten}” saved: ${emails.length} valid`
              + (parsed.trung ? ` · duplicates ${parsed.trung}` : '') + (dropped ? ` · skipped ${dropped} (${parsed.bo.slice(0, 3).join(', ')})` : '') + '.',
        });
      }).catch((e) => json(500, { error: `Saving the group failed: ${(e && e.message) || e}` }));
      return true;
    }

    // Add / remove admins. People in ADMIN_EMAILS are super admins and cannot be removed
    // here — if every UI admin is lost, there is still a way in.
    if (req.method === 'POST' && p === '/_admins') {
      if (!admin) { json(403, { error: 'Only admins can do this.' }); return true; }
      readBody(req).then((b) => {
        if (!b) return json(400, { error: 'Invalid body.' });
        const e = mail(b.email);
        if (!EMAIL_RE.test(e) || !DOMAIN_OK_RE.test(e)) return json(422, { error: `Only email addresses at ${DOMAIN_TEN} are accepted.` });
        if ((ctx.ADMINS || []).map(mail).includes(e)) {
          return json(422, { error: `${e} is a built-in admin and cannot be changed here.` });
        }
        if (b.xoa && !books.addedAdmins.includes(e)) return json(200, { ok: true, ds: books.addedAdmins.slice(), message: `${e} is not an admin.` });
        if (b.xoa) books.addedAdmins = books.addedAdmins.filter((x: string) => x !== e);
        else if (!books.addedAdmins.includes(e)) books.addedAdmins = books.addedAdmins.concat([e]).slice(0, 50);
        else return json(200, { ok: true, ds: books.addedAdmins.slice(), message: `${e} is already an admin.` });
        writeJson(addedAdminsFile(), books.addedAdmins);
        logAccess(user.email, 'admin', b.xoa ? `removed admin rights from ${e}` : `made ${e} an admin`);
        json(200, { ok: true, ds: books.addedAdmins.slice(), message: b.xoa ? `Removed admin rights from ${e}.` : `${e} is now an admin.` });
      }).catch((err) => json(500, { error: `Updating the admin list failed: ${(err && err.message) || err}` }));
      return true;
    }

    return false;
  };
};
