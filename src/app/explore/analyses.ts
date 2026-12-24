// analyses.ts — saved analyses of Explore: the views (tabs) a person built on one model, under a name, opened on any
// device and shared with others. Design: the Explore design notes §6.
//
//   GET  /_analyses/list                         the analyses this person may open (?all=1: everyone's, admins only)
//   GET  /_analyses/get?id=[&n=]                 one of them (or an earlier version of it)
//   GET  /_analyses/versions?id=                 who saved what, when
//   POST /_analyses/save    { id?, rev, name, model, views, cur }    a new one, or the next version of one
//   POST /_analyses/rename  { id, name }
//   POST /_analyses/share   { id, grants, check? }                   check: only say who could not open it
//   POST /_analyses/restore { id, n? }           version n becomes the newest; without n: back from the trash
//   POST /_analyses/delete  { id }               into the trash, 30 days
//
// Only the way of looking is kept, never numbers: opening one asks the source again, as the person who opens it.
//   • Sharing an analysis never shares its model. Without Build on the model a person sees the name and whom to ask.
//   • Filter values of the row-level-security column outside the reader's scope do not leave the server (query/scopevalues.js).
//   • Saving states the version it started from (rev). Somebody saved in between → 409, nothing is overwritten.
// Storage: <DATA>/analyses/<id>/index.json + v<N>.json, the newest 20 versions. In the nightly backup like all of <DATA>.

import type { Dict, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import crypto = require('node:crypto');
import { writeFile, removeDir } from '../lib/atomic.js';
import { mail, readBody, jsonTo } from '../lib/http-util.js';
import W = require('../viz/view.js');
import hide = require('../query/scopevalues.js');

const MAX_BYTES = 256 * 1024, MAX_VIEWS = 20, MAX_VERSIONS = 20, MAX_PER_OWNER = 500, MAX_GRANTS = 200, TRASH_DAYS = 30;
let ctx: any = null, book = new Map();                          // ctx: { DATA, isAdmin, isGuest, models, groups, inGroup }
const DIR = () => path.join(ctx.DATA, 'analyses');
const okId = (id: string) => /^a[a-f0-9]{10}$/.test(String(id || ''));
const readJson = (f: any) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const store = (a: Dict) => writeFile(path.join(DIR(), a.id, 'index.json'), JSON.stringify(a, null, 1), { mode: 0o600 });
const verFile = (a: Dict, n: any) => path.join(DIR(), a.id, `v${n}.json`);

function init(c: any) {
  ctx = c; book = new Map(); fs.mkdirSync(DIR(), { recursive: true });
  for (const id of fs.readdirSync(DIR()).filter(okId)) { const a = readJson(path.join(DIR(), id, 'index.json')); if (a && a.id === id) book.set(id, a); }
}
/** The trash is emptied when somebody looks at the list: no timer. */
function purge() {
  for (const a of book.values()) if (a.deletedAt && a.deletedAt < Date.now() - TRASH_DAYS * 86400e3) { book.delete(a.id); try { removeDir(path.join(DIR(), a.id)); } catch (e) { console.log(`[analyses] ${a.id} was not removed: ${e.message}`); } }
}

// ── who may do what ────────────────────────────────────────────────────────────────────────────
const isGuest = (u: any) => !u || !u.email || !!(ctx.isGuest && ctx.isGuest(u));
const matches = (g: Dict, e: string) => g.kieu === 'all' || (g.kieu === 'nguoi' && mail(g.id) === e) || (g.kieu === 'nhom' && ctx.inGroup(g.id, e));
/** Share and delete: the owner and admins. */
const canManage = (u: any, a: Dict) => !isGuest(u) && (ctx.isAdmin(u) || a.owner === mail(u.email));
const canEdit = (u: any, a: Dict) => !isGuest(u) && (canManage(u, a) || (a.grants || []).some((g: Dict) => g.role === 'edit' && matches(g, mail(u.email))));
function canSee(u: any, a: Dict) {
  if (isGuest(u)) { const m = ctx.models.get(a.model); return !!(m && ctx.models.build(u, m)) && (a.grants || []).some((g: Dict) => g.kieu === 'all'); }      // live demo: what is shared with everyone, on a demo model
  return canManage(u, a) || (a.grants || []).some((g: any) => matches(g, mail(u.email)));
}
const find = (u: any, id: string | null) => { const a = book.get(String(id || '')); return a && !a.deletedAt && canSee(u, a) ? a : null; };

function cleanGrants(list: any) {
  const groups = new Set<any>(ctx.groups().map((g: Dict) => g.id)), seen = new Set<any>(), out: any[] = [];
  for (const g of (Array.isArray(list) ? list : []).slice(0, MAX_GRANTS)) {
    const kieu = ['nguoi', 'nhom', 'all'].includes(g && g.kieu) ? g.kieu : ''; if (!kieu) continue;
    const id = kieu === 'all' ? '' : kieu === 'nguoi' ? mail(g.id) : String(g.id || '').trim();
    if (kieu === 'nguoi' && !/^[^\s@]+@[^\s@]+$/.test(id)) throw new Error(`Not an email address: ${String(g.id || '').slice(0, 60)}`);
    if (kieu === 'nhom' && !groups.has(id)) throw new Error('Select a group.');
    if (seen.has(kieu + id)) continue; seen.add(kieu + id);
    out.push({ kieu, id, role: g.role === 'edit' ? 'edit' : 'view' });
  }
  return out;
}
/** Of the people and groups it is shared with, those the model is not shared with: they would see the name only. */
function cannotOpen(a: Dict, grants: any[]) {
  const m = ctx.models.get(a.model); if (!m) return [];
  const open = (m.build || []).some((g: Dict) => g.kieu === 'all'), names = new Map<string, any>(ctx.groups().map((g: Dict) => [g.id, g.name]));
  return grants.filter((g: Dict) => !open && (g.kieu === 'nguoi' ? !ctx.models.build({ email: g.id }, m) : !(m.build || []).some((b: Dict) => b.kieu === g.kieu && b.id === g.id)))
    .map((g: Dict) => (g.kieu === 'all' ? 'All signed-in users' : g.kieu === 'nhom' ? names.get(g.id) || g.id : g.id));
}

// ── content ────────────────────────────────────────────────────────────────────────────────────
function cleanViews(views: any[]) {
  if (!Array.isArray(views) || !views.length) throw new Error('There is no view to save.');
  if (views.length > MAX_VIEWS) throw new Error(`An analysis can have at most ${MAX_VIEWS} views.`);
  return views.map((v, i) => ({ name: String((v && v.name) || 'View ' + (i + 1)).slice(0, 60), S: W.norm(v && v.S) }));
}
const cleanName = (n: any) => { const s = String(n || '').trim().slice(0, 120); if (!s) throw new Error('Enter a name.'); return s; };
/** The views as this person may see them → { views, cur, removed } or null when a version is gone. */
function content(u: any, a: Dict, n: any) {
  const v = readJson(verFile(a, n)), m = ctx.models.get(a.model); if (!v || !m) return null;
  const o = { model: m, column: m.rls && m.rls.column, scope: ctx.models.scopeOf(u, m) };
  let removed = 0;
  const views = v.views.map((x: Dict) => { const r = hide.strip(x.S, o); removed += r.removed; return { name: x.name, S: r.state }; });
  return { views, cur: Math.min(v.cur || 0, views.length - 1), removed };
}
/** What everyone who may see it gets: never the grants or the content. */
function headOf(u: any, a: Dict) {
  const m = ctx.models.get(a.model), may = !!m && ctx.models.build(u, m), last = a.versions[a.versions.length - 1];
  return { id: a.id, name: a.name, owner: a.owner, yours: a.owner === mail(u.email), canEdit: canEdit(u, a), canManage: canManage(u, a), shared: (a.grants || []).length > 0,
    rev: a.current, updated: last.at, by: last.by, views: last.views, open: may, model: may ? a.model : undefined, modelName: may ? m.name : undefined, modelGone: !m || undefined, modelOwner: m && !may ? m.owner : undefined };
}
function addVersion(u: any, a: Dict, views: any, cur: number) {
  const n = a.current + 1;
  writeFile(verFile(a, n), JSON.stringify({ views, cur }), { mode: 0o600 });
  a.versions.push({ n, at: Date.now(), by: mail(u.email), views: views.length });
  const old = a.versions.splice(0, Math.max(0, a.versions.length - MAX_VERSIONS));
  a.current = n; a.updated = Date.now(); store(a); book.set(a.id, a);          // the index names the new version before older files go
  old.forEach((v: Dict) => { try { fs.unlinkSync(verFile(a, v.n)); } catch { /* already gone */ } });
}
const conflict = (a: Dict) => { const v = a.versions[a.versions.length - 1]; return { error: `${v.by} saved this analysis while you were working on it. Nothing was overwritten.`, conflict: true, by: v.by, at: v.at, rev: a.current }; };

function save(u: any, b: Dict) {
  const views = cleanViews(b.views), cur = Math.max(0, Math.min(views.length - 1, Math.round(Number(b.cur)) || 0));
  if (Buffer.byteLength(JSON.stringify(views)) > MAX_BYTES) throw new Error('This analysis is too large to save (more than 256 KB). Remove views, or groups with many values.');
  if (!b.id) {
    const m = ctx.models.get(b.model); if (!m || !ctx.models.build(u, m)) return [404, { error: 'Model not found or not shared with you.' }];
    const who = mail(u.email);
    if ([...book.values()].filter((x) => x.owner === who && !x.deletedAt).length >= MAX_PER_OWNER) throw new Error(`You already have ${MAX_PER_OWNER} analyses. Delete some of them first.`);
    const a = { id: 'a' + crypto.randomBytes(5).toString('hex'), name: cleanName(b.name), model: m.id, owner: who, grants: [] as any[], created: Date.now(), current: 0, versions: [] as any[] };
    addVersion(u, a, views, cur);
    console.log(`[analyses] ${who} saved ${a.id}`);
    return [200, { analysis: headOf(u, a) }];
  }
  const a = find(u, b.id); if (!a) return [404, { error: 'Analysis not found or not shared with you.' }];
  if (!canEdit(u, a)) return [403, { error: 'You can view this analysis, not change it. Save it as a copy.' }];
  const m = ctx.models.get(a.model); if (!m || !ctx.models.build(u, m)) return [404, { error: 'Model not found or not shared with you.' }];
  if (Number(b.rev) !== a.current) return [409, conflict(a)];
  const now = content(u, a, a.current);
  // Their copy lacks values the others still need; saving it over the original would take those away from everyone.
  if (now && now.removed) return [403, { error: 'This analysis uses values outside your scope. Saving it here would remove them for everyone. Save it as a copy.' }];
  if (b.name !== undefined) a.name = cleanName(b.name);
  addVersion(u, a, views, cur);
  return [200, { analysis: headOf(u, a) }];
}

// ── API ────────────────────────────────────────────────────────────────────────────────────────
function api(req: Req, res: Res, url: URL, user: User) {
  if (!url.pathname.startsWith('/_analyses/')) return false;
  const json = jsonTo(res), what = url.pathname.slice(11), ask = url.searchParams;
  if (!user || !user.email) { json(403, { error: 'Sign in to use analyses.' }); return true; }
  const none = () => { json(404, { error: 'Analysis not found or not shared with you.' }); return true; };
  if (req.method === 'GET') {
    if (what === 'list') {
      purge();
      const all = ask.get('all') === '1' && ctx.isAdmin(user) && !isGuest(user), e = mail(user.email), mine = (a: Dict) => a.owner === e || (a.grants || []).some((g: any) => matches(g, e));
      const items = [...book.values()], deleted = isGuest(user) ? [] : items.filter((a) => a.deletedAt && (a.owner === e || (all && canManage(user, a))));
      const creator = !isGuest(user) && ctx.isAdmin(user);
      json(200, { analyses: items.filter((a) => !a.deletedAt && canSee(user, a) && (all || isGuest(user) || mine(a))).map((a) => headOf(user, a)).sort((x, y) => y.updated - x.updated),
        deleted: deleted.map((a) => ({ id: a.id, name: a.name, deletedAt: a.deletedAt })), admin: creator, canSave: !isGuest(user),
        // For sharing: the groups this person belongs to; admins see every group.
        groups: isGuest(user) ? [] : ctx.groups().filter((g: Dict) => creator || ctx.inGroup(g.id, e)) });
      return true;
    }
    const a = find(user, ask.get('id')); if (!a) return none();
    const head = headOf(user, a);
    if (what === 'versions') { if (!head.canEdit) { json(403, { error: 'You can view this analysis, not change it.' }); return true; } json(200, { versions: a.versions.slice().reverse(), rev: a.current }); return true; }
    if (what !== 'get') { json(404, { error: 'not found' }); return true; }
    if (!head.open) { json(200, { analysis: head }); return true; }              // the name, and whom to ask
    const n = ask.get('n') && head.canEdit ? Number(ask.get('n')) : a.current, c = a.versions.some((v: Dict) => v.n === n) ? content(user, a, n) : null;
    if (!c) { json(404, { error: 'This version is no longer available.' }); return true; }
    json(200, { analysis: Object.assign(head, { n }, c, head.canManage ? { grants: a.grants || [] } : {}) });
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (isGuest(user)) { json(403, { error: 'Live demo: saving is available in your own installation of Dixi. Your views remain in this browser.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  readBody(req, 2 * MAX_BYTES).then((b) => {
    if (!b) return json(400, { error: 'Invalid JSON.' });
    try {
      if (what === 'save') return json(...(save(user, b) as [number, any]));
      const gone = book.get(String(b.id || ''));
      if (what === 'restore' && b.n === undefined) {
        if (!gone || !gone.deletedAt || !canManage(user, gone)) return none();
        delete gone.deletedAt; store(gone); return json(200, { analysis: headOf(user, gone) });
      }
      const a = find(user, b.id); if (!a) return none();
      if (what === 'restore') {
        if (!canEdit(user, a)) return json(403, { error: 'You can view this analysis, not change it.' });
        const v = a.versions.find((x: Dict) => x.n === Number(b.n)), c = v && readJson(verFile(a, v.n));
        if (!c) return json(404, { error: 'This version is no longer available.' });
        const mine = content(user, a, v.n); if (!mine || mine.removed) return json(403, { error: 'This version uses values outside your scope. Ask the owner to restore it.' });
        addVersion(user, a, c.views, c.cur || 0); a.versions[a.versions.length - 1].from = v.n; store(a);
        return json(200, { analysis: headOf(user, a) });
      }
      if (!canManage(user, a) && !(what === 'rename' && canEdit(user, a))) return json(403, { error: 'Only the owner of this analysis or an admin can do this.' });
      if (what === 'rename') { a.name = cleanName(b.name); store(a); return json(200, { analysis: headOf(user, a) }); }
      if (what === 'share') {
        const grants = cleanGrants(b.grants), m = ctx.models.get(a.model), left = cannotOpen(a, grants);
        if (!b.check) { a.grants = grants; store(a); console.log(`[analyses] ${mail(user.email)} shared ${a.id} with ${grants.length}`); }
        return json(200, { analysis: headOf(user, a), grants, cannotOpen: left, modelOwner: m && m.owner });
      }
      if (what === 'delete') { a.deletedAt = Date.now(); store(a); return json(200, { ok: true }); }
      return json(404, { error: 'not found' });
    } catch (e) { return json(422, { error: String((e && e.message) || e).slice(0, 400) }); }
  }).catch((e) => json(500, { error: String((e && e.message) || e) }));
  return true;
}
export { init, api };
