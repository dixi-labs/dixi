// cockpit-api/requests.ts — «Request access» and the answer to it.
// /_access_request · /_access_request/answer

import type { Dict } from '../types/core.js';
import { mail, readBody } from '../lib/http-util.js';
import { ctx } from '../cockpit-core/books.js';
import { canOwn, grantsOf, setGrants, DOMAIN_OK_RE, DOMAIN_TEN } from '../cockpit-core/access.js';
import requests = require('../cockpit-core/requests.js');
import { codeOf } from '../cockpit-core/labels.js';

/** An e-mail when this server can send one; without SMTP the request waits on the Reports page of whoever answers. */
const tell = (to: any[], message: Dict) => { try { if (ctx.notifyMail) ctx.notifyMail(to, message); } catch (e) { console.log(`[requests] mail: ${e.message}`); } };
const nameOf = (id: string) => `${codeOf(id)} · ${(ctx.REPORTS.find((r: Dict) => r.id === id) || {} as Dict).title || id}`;

export = () => ({ req, user, admin, json, p }: Dict) => {
  if (req.method !== 'POST' || (p !== '/_access_request' && p !== '/_access_request/answer')) return false;
  readBody(req).then((b) => {
    if (!b) return json(400, { error: 'Invalid body.' });
    if (p === '/_access_request') {
      const id = String(b.id || ''), r = requests.ask(user, id, b.note);
      if (r.error) return json(r.code, { error: r.error });
      if (r.isNew) {
        if (id) ctx.note(id, `${mail(user.email)} requested access`);
        const note = String(b.note || '').replace(/\s+/g, ' ').trim().slice(0, 300);
        tell(requests.answerers(id), { subject: id ? `Access request: ${nameOf(id)}` : 'Access request', button: 'Open Dixi', path: '',
          lines: [`${mail(user.email)} requests access to ${id ? nameOf(id) : 'Dixi and sees no report yet'}.`, note ? `Message: ${note}` : '', 'Allow or decline the request at the top of the Reports page.'] });
      }
      return json(200, { ok: true, message: 'Request sent.' });
    }
    // The answer. An owner answers for their reports; a request without a report is for an admin, who chooses the report.
    const email = mail(b.email), asked = String(b.id || ''), id = asked || String(b.report || '');
    if (!requests.hasAsked(email, asked)) return json(404, { error: 'This request was already answered.' });
    if (asked ? !canOwn(user, asked) : !admin) return json(403, { error: 'Only the report owner can answer this request.' });
    if (!b.allow) {
      requests.decline(email, asked, user.email);
      if (asked) ctx.note(asked, `${user.email} declined the access request of ${email}`);
      return json(200, { ok: true, message: 'Request declined.' });
    }
    if (!id || !ctx.state[id] || /-preview$/.test(id)) return json(422, { error: 'Select a report.' });
    if (!canOwn(user, id)) return json(403, { error: 'Only the report owner can change access.' });
    if (!DOMAIN_OK_RE.test(email)) return json(422, { error: `A valid email at ${DOMAIN_TEN} is required.` });
    if (!requests.roleNow(email, id)) {
      // An expired row of the same person is replaced, not kept next to the new one.
      setGrants(id, grantsOf(id).filter((g) => !(g.kieu === 'nguoi' && mail(g.id) === email)).concat([{ kieu: 'nguoi', id: email, vai: 'xem', den: '' }]), user.email);
      ctx.note(id, `${user.email} gave ${email} view access, as requested`);
    }
    requests.drop(email, asked);
    tell([email], { subject: `You can now open ${nameOf(id)}`, lines: [`${user.email} gave you access to ${nameOf(id)}.`], button: 'Open the report', path: `r/${encodeURIComponent(id)}` });
    const noRows = !!(ctx.rls && ctx.rls.isOn(id) && ctx.rls.isEmpty(ctx.rls.scopeFor({ email }, id)));
    return json(200, { ok: true, id, noRows, message: noRows ? `${email} can open ${codeOf(id)}, but has no row rule yet and will see no data. Add one in Sharing.` : `${email} can now open ${codeOf(id)}.` });
  }).catch((e) => json(500, { error: String((e && e.message) || e) }));
  return true;
};
