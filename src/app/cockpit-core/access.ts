// cockpit-core/access.ts — WHO MAY DO WHAT. Every question about rights is answered here and nowhere else: roles on a report
// (viewer < editor < owner < admin), groups, expiry, owners, and the change of an access list. Who is an admin: server.js. Rows inside a report: rls.js.

import type { Grant, Role } from '../types/access.js';
import type { Dict, User } from '../types/core.js';
import { mail } from '../lib/http-util.js';
import branding = require('../system/branding.js');
import { ctx, books, writeJson, EMAIL_RE, aclFile, grantsFile, visitsFile } from './books.js';

// ── Dixi: customer organization and accepted email domains — set in .env, not hard-coded ──
//   DIXI_ORG_NAME        name shown in «Everyone at …» (default "your organization")
//   DIXI_EMAIL_DOMAINS   email domains that may be granted access, comma-separated, subdomains included
//                        (acme.com accepts a@acme.com and a@hn.acme.com). Empty = accept any domain.
const ORG_ = () => branding.org();
const DIXI_DOMAINS = String(process.env.DIXI_EMAIL_DOMAINS || '').toLowerCase().split(',')
  .map((s) => s.trim().replace(/^@/, '')).filter((s) => /^[a-z0-9.-]+$/.test(s));
const DOMAIN_ALT = DIXI_DOMAINS.map((d) => d.replace(/\./g, '\\.')).join('|');
const EMAIL_OK_SRC = DIXI_DOMAINS.length ? '@([a-z0-9-]+\\.)*(' + DOMAIN_ALT + ')$' : '@[^\\s@]+$';
const DOMAIN_OK_SRC = DIXI_DOMAINS.length ? '^([a-z0-9-]+\\.)*(' + DOMAIN_ALT + ')$' : '^[a-z0-9-]+(\\.[a-z0-9-]+)+$';
const EXAMPLE_DOMAIN = DIXI_DOMAINS[0] || 'example.com';
const DOMAIN_TEN = DIXI_DOMAINS.length ? DIXI_DOMAINS.join(', ') : 'any domain';
/** Settings → Account: the pages a person may start on, and what they chose. */
const START_PAGES = ['bo', 'catalog', 'apps', 'lich'];
const profileOf = (email: string) => books.profiles[mail(email)] || {};
/** 'tools' was a page of its own until 27.12.2026; what people put there is the Apps tab of the Library now. */
const startOf = (email: string) => { const s = profileOf(email).start || ''; return s === 'tools' ? 'apps' : s; };

// ── access ───────────────────────────────────────────────────────────────────
// Three nested roles. Numbers for comparing, strings for display.
const LEVEL_OF: Dict<number> = { xem: 1, sua: 2, chu: 3 };
const ROLE_NAMES = { xem: 'Viewer', sua: 'Editor', chu: 'Report owner', admin: 'Admin' };

function listGroups() {
  return Object.keys(books.groupBook).map((g) => Object.assign({ id: g }, books.groupBook[g]));
}
/** Whether an email belongs to this group. Asked for every report × every group on every page load, so the addresses of a
 *  group are kept as a set (a group that is edited gets a new list, see cockpit-api/people.js). */
const groupSets = new WeakMap();                          // g.emails → { n, has }
function inGroup(g: Dict, e: string) {
  if (!g) return false;
  if (g.loai === 'quyTac') return !!g.duoi && mail(e).endsWith('@' + mail(g.duoi).replace(/^@/, ''));
  const list = g.emails || [];
  let set = groupSets.get(list);
  if (!set || set.n !== list.length) { set = { n: list.length, has: new Set<any>(list.map(mail)) }; groupSets.set(list, set); }
  return set.has.has(mail(e));
}
/** A report's access list. If it is not in the ledger yet, DERIVE it from the old acl.json —
 *  without writing it down, so it works right away with no data-migration step. */
function grantsOf(id: string): Grant[] {
  if (Array.isArray(books.grantBook[id])) return books.grantBook[id];
  const a = books.acl[id];
  const ds: Grant[] = [], sender = draftOwner(id);
  // A new report that waits as a draft belongs to whoever sent it: they check it and correct it. Nothing is written down, so a
  // discarded draft leaves no rights behind; the publication writes the owner (cockpit-api/packages.js).
  if (sender) ds.push({ kieu: 'nguoi', id: sender, vai: 'chu', den: '' });
  // A report with no rows in either ledger (new report, preview of a new report) is PRIVATE:
  // on a public install, reading «not declared» as «Everyone» would put the report on the internet the moment it is uploaded.
  // Reports in reports.json stay public as before because init() pre-writes a public acl for them.
  if (a && a.public) ds.push({ kieu: 'all', id: '', vai: 'xem' });
  for (const e of (a && a.viewers) || []) ds.push({ kieu: 'nguoi', id: mail(e), vai: 'xem' });
  return ds;
}
/** Who sent a NEW report that still waits as a draft; '' once a report with this code is published, or without a draft. */
function draftOwner(id: string) {
  const p = books.pendingPkg[id];
  return p && p.moi && !(ctx.state && ctx.state[id]) ? mail(p.owner || (p.meta || {} as Dict).by) : '';
}
/** Access expiry: empty means forever. Expiry counts from THE NEXT DAY, so setting today as the expiry
 *  still lets you in today — the way people read the word «until». */
function isExpired(g: Grant) { return !!(g && g.den) && String(g.den) < ctx.vnDate(); }
function granteeName(g: Grant) {
  if (!g) return '';
  if (g.kieu === 'all') return 'Everyone at ' + ORG_();
  if (g.kieu === 'nhom') return `group ${(books.groupBook[g.id] || {} as Dict).ten || g.id}`;
  return g.id;
}
/** Collect every grant row matching an email on a report. Returns the highest role WITH
 *  SOURCES — so the «View as» box can say why that person gets in, not
 *  just yes or no. Expired rows are still listed but do not count toward the role. */
function accessOf(email: string, id: string): { vai: Role | ''; nguon: Dict[] } {
  const e = mail(email);
  if (!e) return { vai: '', nguon: [] as any[] };
  const source: any[] = [];
  let highest = 0;
  for (const g of grantsOf(id)) {
    const b = LEVEL_OF[g.vai] || 0;
    if (!b) continue;
    let tooNew = '';
    if (g.kieu === 'all') tooNew = 'Everyone at ' + ORG_();
    else if (g.kieu === 'nguoi' && mail(g.id) === e) tooNew = 'granted directly';
    else if (g.kieu === 'nhom' && inGroup(books.groupBook[g.id], e)) tooNew = granteeName(g);
    if (!tooNew) continue;
    source.push({ qua: tooNew, vai: g.vai, den: g.den || '', het: isExpired(g) });
    if (!isExpired(g) && b > highest) highest = b;
  }
  return { vai: highest === 3 ? 'chu' : highest === 2 ? 'sua' : highest === 1 ? 'xem' : '', nguon: source };
}
/** A person's highest role on a report: 'admin' | 'chu' | 'sua' | 'xem' | ''. */
function roleText(user: User, id: string): Role | 'admin' | '' {
  if (ctx.isAdmin(user)) return 'admin';
  const role = accessOf(user && user.email, id).vai;
  // Anonymous guest (DIXI_GUEST_USER — public page without sign-in) may ONLY view, whatever the access ledger
  // grants by mistake: one wrong click on «Everyone = Editor» must not turn the whole internet into editors.
  if (role && ctx.isGuest && ctx.isGuest(user)) return 'xem';
  return role;
}
const levelOf = (v: Role | 'admin' | '') => (v === 'admin' ? 9 : LEVEL_OF[v] || 0);
function canView(user: User, id: string) { return levelOf(roleText(user, id)) >= 1; }
/** May open this report or this draft (id with «-preview»). A draft follows its report, but never for people without an account: nobody
 *  has published it yet, or answered whether it holds personal data. */
function canOpen(user: User, id: string) {
  const base = String(id).replace(/-preview$/, '');
  return canView(user, base) && (base === id || !(ctx.isGuest && ctx.isGuest(user)));
}
function canEdit(user: User, id: string) { return levelOf(roleText(user, id)) >= 2; }
/** May read WHY a run failed, and its log: whoever can edit the report and sees all of its rows. Reason and log quote the source (names of
 *  files, columns, values), and row rules limit editors too (rls.js scopeFor). `id` of a preview: its own package may add the rules. `counts` = rls.counts(), for a whole list. */
function seesReason(user: User, id: string, counts?: any) {
  const base = String(id).replace(/-preview$/, '');
  return canOwn(user, base) || (canEdit(user, base) && !(ctx.rls && ctx.rls.isOn(id, counts) && ctx.rls.scopeFor(user, base)));
}
/** What this person may know of a run: everything, or only that it failed. s = { error?, step?, chay?, log? }; returns a copy to spread. */
function runTextFor(user: User, id: string, s: any, counts?: any) {
  if (seesReason(user, id, counts)) return s;
  const o = Object.assign({}, s);
  if (o.error) o.error = 'The last refresh failed.';
  if (o.step) o.step = '';
  if (o.log) o.log = [];
  if (o.chay) o.chay = Object.fromEntries(Object.entries<any>(o.chay).map(([k, v]) => [k, Object.assign({}, v, { step: '' })]));
  return o;
}
function canOwn(user: User, id: string) { return levelOf(roleText(user, id)) >= 3; }

/** May edit at least one published report: an Editor of this installation, wherever that right comes from. */
const editsAny = (user: User) => ctx.REPORTS.some((r: Dict) => !r.preview && canEdit(user, r.id));
/** May send a NEW report as a draft (SQL and a page, never code that runs on the server: mcp.js, dash-report.js). An admin publishes it. */
const mayDraft = (user: User) => ctx.isAdmin(user) || (!(ctx.isGuest && ctx.isGuest(user)) && editsAny(user));

/** Report owner = the person (or group) holding the unexpired «chu» role. There is no separate owner ledger:
 *  the owner LIVES IN the access table, so changing owner and granting access are the same action, and there is
 *  never a case of two places declaring two different owners. */
function ownersOf(id: string) {
  const today = ctx.vnDate();
  return grantsOf(id)
    .filter((g) => g.vai === 'chu' && g.kieu !== 'all' && !(g.den && String(g.den) < today))
    .map((g) => ({ kieu: g.kieu, id: g.id, luc: g.luc || 0, boi: g.boi || '' }));
}
/** A newly created report with no owner gets its CREATOR as owner. «No owner» is a state
 *  nobody wants yet it would be the default — asking one more question at creation just gets clicked past,
 *  so preset it and allow changing, instead of forcing a choice. */
function setOwnerIfNone(id: string, email: string) {
  const e = mail(email);
  if (!id || !EMAIL_RE.test(e)) return false;
  if (ownersOf(id).length) return false;
  const ds = grantsOf(id).map((g) => Object.assign({}, g));
  ds.push({ kieu: 'nguoi', id: e, vai: 'chu', den: '' });
  setGrants(id, ds, e);
  ctx.note(id, `${e} is the report owner (creator)`);
  return true;
}
function visibleReports(user: User) { return ctx.REPORTS.filter((r: Dict) => canOpen(user, r.id)); }

/** Addresses of `next` outside the allowed domains (DIXI_EMAIL_DOMAINS) that did not have access before: the first one, or ''. */
function outsiderIn(id: string, next: any[]) {
  const had = new Set(grantsOf(id).filter((g) => g.kieu === 'nguoi').map((g) => mail(g.id)));
  const g = (next || []).find((x) => x && x.kieu === 'nguoi' && EMAIL_RE.test(mail(x.id)) && !had.has(mail(x.id)) && !DOMAIN_OK_RE.test(mail(x.id)));
  return g ? mail(g.id) : '';
}
/** Save a report's access list. Always keeps acl.json in sync so the backup export
 *  button and old builds can still read it. */
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function setGrants(id: string, ds: Grant[], by: string) {
  const before = grantsOf(id).map((g) => Object.assign({}, g));
  const oldById: Dict = {};
  for (const g of before) oldById[`${g.kieu}:${mail(g.id)}`] = g;
  const out: any[] = [];
  const seen = new Set<any>();
  for (const g of (ds || [])) {
    const kind = ['nguoi', 'nhom', 'all'].includes(g && g.kieu) ? g.kieu : '';
    // «Everyone» may only VIEW: edit / owner must be granted to a named person or group.
    const role = kind === 'all' ? 'xem' : (LEVEL_OF[g && g.vai] ? g.vai : 'xem');
    if (!kind) continue;
    const gid = kind === 'all' ? '' : String(g.id || '').trim();
    if (kind === 'nguoi' && !EMAIL_RE.test(mail(gid))) continue;
    if (kind === 'nhom' && !books.groupBook[gid]) continue;
    const key = `${kind}:${mail(gid)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const until = DAY_RE.test(String((g && g.den) || '')) ? String(g.den) : '';
    const current = oldById[key];
    // Unchanged rows keep who granted / when; changed rows record the person who just edited.
    const changed = !current || current.vai !== role || (current.den || '') !== until;
    out.push({
      kieu: kind, id: kind === 'nguoi' ? mail(gid) : gid, vai: role, den: until,
      boi: changed ? (mail(by) || (current && current.boi) || '') : (current.boi || ''),
      luc: changed ? Date.now() : (current.luc || 0),
    });
  }
  books.grantBook[id] = out.slice(0, 200);
  writeJson(grantsFile(), books.grantBook);
  books.acl[id] = {
    public: out.some((g) => g.kieu === 'all'),
    viewers: out.filter((g) => g.kieu === 'nguoi').map((g) => g.id),
  };
  try { writeJson(aclFile(), books.acl); } catch { /* only a copy for older builds: the access itself is saved */ }
  return books.grantBook[id];
}
/** Signature of a report's access ledger. The browser sends it back on save; a mismatch means
 *  someone else just edited it, and saving anyway would overwrite their changes. */
function grantsMarkOf(id: string) {
  const ds = grantsOf(id);
  const s = ds.map((g) => `${g.kieu}:${mail(g.id)}:${g.vai}:${g.den || ''}`).sort().join('|');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return `${ds.length}-${(h >>> 0).toString(36)}`;
}
function setAcl(id: string, next: Dict, by: any) {
  const viewers = Array.from(new Set<any>((next.viewers || []).map((s: any) => mail(s)).filter((s: string) => EMAIL_RE.test(s)))).slice(0, 200);
  const keptOwners = grantsOf(id).filter((g) => g.vai !== 'xem');
  return setGrants(id, keptOwners
    .concat(next.public ? [{ kieu: 'all', id: '', vai: 'xem' }] : [])
    .concat(viewers.map((e) => ({ kieu: 'nguoi', id: e, vai: 'xem' }))), by);
}

// ── access change log ────────────────────────────────────────────────────────
// The access ledger only keeps the final state, so it cannot answer «who granted whom, and
// when». This ledger keeps a human-readable description sentence, plus before/after snapshots
// for the recent entries so they can still be checked when there is a dispute.

// ── who has ever opened the cockpit ──────────────────────────────────────────
/** Record that someone just opened Dixi: any page, also only the link of a report (server.ts asks). Writes AT MOST ONCE PER DAY per person:
 *  this ledger syncs to the store, writing on every page open is a wasted network call each time. */
function actAs(user: User) {
  const e = mail(user && user.email);
  if (!e) return null;
  const current = books.visits[e] || {};
  const day = ctx.vnDate();
  if (current.ngay === day) return current;
  books.visits[e] = { ten: (user.name || current.ten || ''), ngay: day, lan: Date.now(), docDen: current.docDen || 0 };
  writeJson(visitsFile(), books.visits);
  return books.visits[e];
}
const hasVisited = (e: string) => !!books.visits[mail(e)];
/** Accepted email domains — per DIXI_EMAIL_DOMAINS (subdomains included). */
const DOMAIN_OK_RE = new RegExp(EMAIL_OK_SRC);
const addedAdminsList = () => books.addedAdmins.slice();
/** List of people who have ever opened the cockpit — so the add-access box can suggest people, not
 *  just groups. The app has no staff directory, so this is the only source of names. */
function visitorList() {
  return Object.keys(books.visits).map((e) => ({ email: e, ten: (books.visits[e] || {} as Dict).ten || '' }))
    .sort((a, b) => a.email.localeCompare(b.email)).slice(0, 500);
}
// ── Extension hooks (extensions.js, docs/extensions.md) ────────────────────────────────────────────────────
// Open default = no restriction: with no extension loaded `refusal` always answers '' and nothing here changes behaviour.
/** People who may change reports: admins + every person with edit / owner rights on at least one report. */
function editorList() {
  const ai = new Set<any>();
  (ctx.ADMINS || []).forEach((e: any) => ai.add(mail(e)));
  books.addedAdmins.forEach((e: any) => ai.add(mail(e)));
  const reports = ctx.REPORTS.filter((r: Dict) => !r.preview);
  const candidates = new Set(Object.keys(books.visits));
  Object.keys(books.grantBook).forEach((id) => (books.grantBook[id] || []).forEach((g: Dict) => { if (g.kieu === 'nguoi' && g.id) candidates.add(mail(g.id)); }));
  // One walk over the grants, then one over each group that may edit: asking accessOf for every person × every report took
  // most of the time of the page once there were hundreds of both.
  const editing = new Set<any>();                                   // groups with edit / owner rights somewhere
  let everyone = false;
  for (const r of reports) for (const g of grantsOf(r.id)) {
    if ((LEVEL_OF[g.vai] || 0) < 2 || isExpired(g)) continue;
    if (g.kieu === 'nguoi') ai.add(mail(g.id));
    else if (g.kieu === 'nhom') editing.add(g.id);
    else if (g.kieu === 'all') everyone = true;
  }
  if (everyone) candidates.forEach((e) => ai.add(e));
  for (const id of editing) if (books.groupBook[id]) candidates.forEach((e) => { if (inGroup(books.groupBook[id], e)) ai.add(e); });
  return [...ai].filter((e) => e && e.includes('@'));
}

export {
  EMAIL_OK_SRC, DOMAIN_OK_SRC, EXAMPLE_DOMAIN, DOMAIN_TEN, ORG_, LEVEL_OF, ROLE_NAMES, listGroups, inGroup, grantsOf, isExpired, accessOf, roleText,
  canView, canOpen, outsiderIn, canEdit, seesReason, runTextFor, canOwn, editsAny, mayDraft, draftOwner, ownersOf, setOwnerIfNone, visibleReports, setGrants, grantsMarkOf, setAcl, actAs, hasVisited, DOMAIN_OK_RE,
  addedAdminsList, visitorList, editorList, START_PAGES, profileOf, startOf,
};
