'use strict';
// cockpit-core/approvals.js — who has to look at a draft before readers get it (the approvals design notes).
// The level of a draft comes from draftreview.js; this file keeps the setting, the answers people gave, and says whether they are enough.
//
// The second person = somebody other than whoever SENT the draft, who owns the report or is an admin (both see every row).
// An answer belongs to one draft and to the version that was published at that moment: when either changes it no longer counts.
// Kept on the version itself (versions.json): `ok` = approved, `ask` = changes requested, `review` = how it was published.
const { ctx, books, writeJson, versionsFile, approvalsFile } = require('./books.js');
const { mail } = require('../http-util.js');
const { canOwn, ownersOf, inGroup, profileOf } = require('./access.js');

const itemOf = (id, v) => ((books.versions[id] || {}).items || []).find((x) => x.v === v) || null;
const isOn = () => !!(books.approvals && books.approvals.on);
const setting = () => ({ on: isOn(), log: ((books.approvals || {}).log || []).slice(0, 20) });
function setOn(on, by) {
  if (on === isOn()) return;
  books.approvals = { on, log: [{ at: Date.now(), by: mail(by), on }].concat((books.approvals || {}).log || []).slice(0, 100) };
  writeJson(approvalsFile(), books.approvals);
}

/** A version by name and time: a number can come back after the newest version was deleted. */
const keyOf = (id, v) => { const it = itemOf(id, v); return it ? `${v}@${it.at}` : String(v || ''); };
const draftKey = (id) => keyOf(id, (books.pendingPkg[id] || {}).v);
const baseKey = (id) => (ctx.state[id] ? keyOf(id, (books.versions[id] || {}).active || 'src') : '');
/** Whoever sent the package, as the server noted it when the package arrived: the person behind the token when an AI wrote it. */
const senderOf = (id) => { const p = books.pendingPkg[id] || {}; return mail((itemOf(id, p.v) || {}).by || (p.meta || {}).by); };
const nameOf = (email) => profileOf(email).name || mail(email).split('@')[0];

/** Everybody who may approve drafts of this report: { emails, more } — more = a group without a list of members. */
function approvers(id) {
  const emails = new Set(ctx.ADMINS.concat(books.addedAdmins).map(mail)); let more = false;
  for (const g of ownersOf(id)) {
    if (g.kieu === 'nguoi') emails.add(mail(g.id));
    else { const group = books.groupBook[g.id]; if (group && group.loai === 'quyTac') { more = true; Object.keys(books.visits).filter((e) => inGroup(group, e)).forEach((e) => emails.add(mail(e))); } else if (group) (group.emails || []).forEach((e) => emails.add(mail(e))); }
  }
  return { emails: [...emails].filter((e) => e && canOwn({ email: e }, id)), more };
}
/** Reports where a draft of the only person in charge could never be approved. */
const withoutSecond = () => ctx.REPORTS.filter((r) => !r.preview && !r.external).filter((r) => { const a = approvers(r.id); return !a.more && a.emails.length < 2; }).map((r) => r.id);

const mayApprove = (user, id) => canOwn(user, id) && mail(user.email) !== senderOf(id);
/** What people said about the waiting draft, as far as it still counts. */
function answers(id) {
  const it = itemOf(id, (books.pendingPkg[id] || {}).v); if (!it) return { ok: null, ask: null };
  const ok = it.ok && it.ok.base === baseKey(id) && mail(it.ok.by) !== senderOf(id) && canOwn({ email: it.ok.by }, id) ? it.ok : null;
  return { ok, ask: it.ask || null };
}
const save = () => writeJson(versionsFile(), books.versions);
/** found = { level, reasons, numbers }: what the approver had in front of them. */
function approve(id, user, found) {
  const it = itemOf(id, (books.pendingPkg[id] || {}).v);
  if (!it) return 'No package is pending publication.';
  it.ok = Object.assign({ by: mail(user.email), at: Date.now(), base: baseKey(id) }, found); delete it.ask;
  save(); ctx.note(id, `${user.email} approved ${it.v}`);
  return null;
}
function requestChanges(id, user, reason) {
  const it = itemOf(id, (books.pendingPkg[id] || {}).v);
  if (!it) return 'No package is pending publication.';
  it.ask = { by: mail(user.email), at: Date.now(), reason: String(reason).trim().slice(0, 1000) }; delete it.ok;
  save(); ctx.note(id, `${user.email} requested changes to ${it.v}: ${it.ask.reason.slice(0, 200)}`);
  return null;
}
/** May this person publish the waiting draft now? null = yes · { status, error }. `level` is worked out on the server, never sent by the browser. */
function gate(id, user, level) {
  if (!isOn()) return null;
  const { ok, ask } = answers(id);
  if (ask) return { status: 409, error: `${nameOf(ask.by)} requested changes: ${ask.reason} Send a corrected draft.`, changes: true };
  if (level !== 'second' || ok || mayApprove(user, id)) return null;
  const names = approvers(id).emails.filter((e) => e !== senderOf(id)).map(nameOf);
  return { status: 403, second: true, error: mail(user.email) === senderOf(id)
    ? `Someone other than you must approve this: ${names.slice(0, 6).join(', ') || 'no other person can approve it yet. An admin can make someone the report owner'}.`
    : `The report owner or an admin must approve this: ${names.slice(0, 6).join(', ')}.` };
}
/** How a version reached readers: kept with it, shown in History. */
function published(id, v, user, found) {
  const it = itemOf(id, v); if (!it) return;
  const ok = it.ok && it.ok.base === found.base ? it.ok : null;
  it.review = { sent: mail(it.by), approved: ok ? ok.by : '', approvedAt: ok ? ok.at : 0, by: mail(user.email), at: Date.now(), against: String(found.base || '').split('@')[0], level: found.level, reasons: found.reasons, numbers: (ok && ok.numbers) || found.numbers || null };
  delete it.ok; delete it.ask; save();
}

module.exports = { setting, isOn, setOn, draftKey, baseKey, senderOf, nameOf, approvers, withoutSecond, mayApprove, answers, approve, requestChanges, gate, published, itemOf };
