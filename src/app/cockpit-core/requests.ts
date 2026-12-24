// cockpit-core/requests.ts — «Request access»: a signed-in person without access asks; the owners of that report answer.
//
// Book: access-requests.json { "<email>|<report id>": { at, note, no?: { at, by } } }. No report id = somebody who sees no report
// at all and cannot name one: the admins answer. A request says nothing the person does not already know: not the title of the
// report, not who owns it. It is over as soon as the person can open the report, however that came about.

import type { Dict, User } from '../types/core.js';
import { mail } from '../lib/http-util.js';
import { ctx, books, writeJson, asksFile } from './books.js';
import { accessOf, canOwn, canView, ownersOf, inGroup, visibleReports, profileOf, addedAdminsList } from './access.js';

const DAY = 86400000, KEEP_DAYS = 60, WAIT_DAYS = 7, MAX_OPEN = 20, MAX_BOOK = 2000, MAX_NOTE = 300;
const keyOf = (email: string, id: string) => `${mail(email)}|${id}`;
const split = (k: any) => { const i = k.lastIndexOf('|'); return { email: k.slice(0, i), id: k.slice(i + 1) }; };
const save = () => writeJson(asksFile(), books.asks);
const isGuest = (user: User) => !!(ctx.isGuest && ctx.isGuest(user));

/** Nothing left to answer: the report is gone, the person got in, or it was so long ago that nobody will. */
function over(k: string, x: Dict) {
  const { email, id } = split(k), user = { email };
  if (Date.now() - x.at > KEEP_DAYS * DAY || (x.no && Date.now() - x.no.at > WAIT_DAYS * DAY)) return true;
  return id ? !ctx.state[id] || canView(user, id) : visibleReports(user).length > 0;
}
function clean() {
  const dead = Object.keys(books.asks).filter((k) => over(k, books.asks[k]));
  if (!dead.length) return;
  dead.forEach((k) => delete books.asks[k]);
  save();
}

/** → { error, code } or { ok, isNew }. Asking twice is one request; a declined one can be repeated after a week. */
function ask(user: User, id: string, note: any) {
  if (!user || !user.email || isGuest(user)) return { code: 403, error: 'Sign in to request access.' };
  if (id && (!ctx.state[id] || /-preview$/.test(id))) return { code: 404, error: 'No such report.' };
  if (id ? canView(user, id) : visibleReports(user).length) return { code: 409, error: 'You already have access. Reload the page.' };
  clean();
  const k = keyOf(user.email, id), old = books.asks[k];
  if (old && old.no) return { code: 409, error: 'This request was declined. You can ask again after 7 days.' };
  if (old) return { ok: true, isNew: false };
  const mine = Object.keys(books.asks).filter((x) => split(x).email === mail(user.email)).length;
  if (mine >= MAX_OPEN || Object.keys(books.asks).length >= MAX_BOOK) return { code: 429, error: 'Too many open requests. Wait for an answer to the earlier ones.' };
  books.asks[k] = { at: Date.now(), note: String(note || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE) };
  save();
  return { ok: true, isNew: true };
}
/** What this person asked for and has no answer to yet, or was declined. */
const stateFor = (user: User, id: string) => { const x = books.asks[keyOf(user && user.email, id)]; return x && !over(keyOf(user.email, id), x) ? { at: x.at, declined: !!x.no } : null; };
/** Requests this person may answer: those for reports they own; an admin also those without a report. */
function pending(user: User) {
  if (isGuest(user)) return [];
  return Object.keys(books.asks).map((k) => Object.assign({ x: books.asks[k] }, split(k)))
    .filter(({ x, email, id }) => !x.no && !over(keyOf(email, id), x) && (id ? canOwn(user, id) : ctx.isAdmin(user)))
    .map(({ x, email, id }) => ({ email, id, at: x.at, note: x.note, name: profileOf(email).name || (books.visits[email] || {} as Dict).ten || '' }))
    .sort((a, b) => a.at - b.at).slice(0, 100);
}
function decline(email: string, id: string, by: any) {
  const x = books.asks[keyOf(email, id)];
  if (x) { x.no = { at: Date.now(), by: mail(by) }; save(); }
}
function drop(email: string, id: string) { if (books.asks[keyOf(email, id)]) { delete books.asks[keyOf(email, id)]; save(); } }
/** Whom to tell: the owners (a group = its members); without any, or without a report, the admins. */
function answerers(id: string) {
  const admins = [...new Set<any>((ctx.ADMINS || []).concat(addedAdminsList()).map(mail))];
  if (!id) return admins;
  const to = ownersOf(id).flatMap((g) => (g.kieu === 'nguoi' ? [mail(g.id)] : ((books.groupBook[g.id] || {} as Dict).emails || []).map(mail).filter((e: any) => inGroup(books.groupBook[g.id], e))));
  return to.length ? [...new Set(to)] : admins;
}

export = { ask, stateFor, pending, decline, drop, answerers, hasAsked: (email: string, id: string) => !!books.asks[keyOf(email, id)], roleNow: (email: string, id: string) => accessOf(email, id).vai };
