// gitpush.ts — reports kept in git: what the command dixi.mjs (this folder) sends and asks (docs/customer/git.md).
//
//   GET /_git/dixi.mjs                    → the command itself, for people who are signed in
//   POST /mcp, git_push | git_pull | git_status → its three questions, answered like any other MCP call
//
// They go through /mcp because everything is already there: personal tokens with a scope, an end and a Revoke button, the limit per
// minute, the audit book, the role looked up at every call; and because that is the one address the reverse proxy of an installation
// lets through without a sign-in page. They are not in the list an AI gets.
//
// Nothing here is a second way in: a push IS propose_change or create_report (mcp.js), with their checks, their limits and their rule
// about who may send what. This file adds where it came from, and three answers in place of a draft: a dry run, «no change», and
// «somebody else's draft waits here». A push never publishes.

import type { Dict, Fn, Req, Res, Tool, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');

let ctx: any = null;            // { lib: mcp.lib, cockpit, rls, REPORTS, state, review, isGuest }
const init = (c: any) => { ctx = c; };
const refuse = (m: string | undefined) => Object.assign(new Error(m), { tool: true });

// ── where it came from ──────────────────────────────────────────────────────────────────────────
/** One line of somebody's text: no control characters (they reach a log and a terminal), cut. */
const line = (s: string | null, max: number) => { const t = String(s == null ? '' : s).replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
/** A link is kept only if it is a plain https address that ends with the commit it is shown for. */
function linkOf(url: any, commit: string) {
  let u; try { u = new URL(String(url || '')); } catch { return ''; }
  return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash && u.href.length <= 400 && u.pathname.endsWith(`/${commit}`) ? u.href : '';
}
/** Where a package came from. token: the name of the token that sent it. Without a commit the rest is missing. */
export interface Source { token?: string; commit?: string; branch?: string; message?: string; url?: string; changed?: boolean }
/** What git says about the files. It is a claim of whoever holds the token, never proof of a person: an author is not even read. */
function sourceOf(s: Dict): Source {
  if (!s || typeof s !== 'object' || !s.commit) return {};
  const commit = String(s.commit).toLowerCase();
  if (!/^[0-9a-f]{7,64}$/.test(commit)) throw refuse('The commit must be a hash of 7 to 64 characters.');
  const url = linkOf(s.url, commit);
  return Object.assign({ commit, branch: line(s.branch, 100), message: line(s.message, 280) }, url ? { url } : {}, s.changed ? { changed: true } : {});
}

/** The checks speak to an AI and name its tools. The same sentence for somebody at a command line. */
const WORDS: [RegExp, string][] = [
  [/ Call list_reports to see the codes you can use\./, ' The folder must be named like the report in its link.'],
  [/ — or change a report you can edit with propose_change\./, '.'], [/ — change it with get_package \+ propose_change\./, '.'],
  [/ Call list_connections for the ids you can use\./, ' Use the id of a connection that exists in this Dixi.'],
  [/ Call plan_refresh first[\s\S]*$/, ' See “The dates a report reads” in the guide (help/git).'],
  [/ \(see get_build_status\)/, ''], [/, then propose again\./, ', then push again.'], [/ \(get_authoring_guide explains it\)/, ''],
  [/ accepted through AI\./, ' accepted.'], [/: through AI only /, ': only '],
  [/^"title":/, 'spec.json: "title":'], [/^"code":/, 'The folder name is the code of the report:'],
];
const plain = (m: any) => WORDS.reduce((s, [from, to]) => s.replace(from, to), String(m));
/** Only a personal token: the token of an app that signed in belongs to an AI, and what an AI sends must be marked as such (propose_change). */
const answered = (fn: any) => async (call: Dict, a: any) => {
  if (call.token.kind) throw refuse('The git command needs a personal token (Account → AI access → Tokens). An app that signed in to Dixi sends reports with its own tools.');
  try { return await fn(call, a || {}); } catch (e) { if (e.tool) e.message = plain(e.message); throw e; }
};

// ── what is there now ───────────────────────────────────────────────────────────────────────────
const idOf = (a: Dict) => String(a.report || '').toLowerCase().trim();
const isLive = (id: string) => ctx.REPORTS.some((r: Dict) => r.id === id);
/** The draft that waits, or null. */
function waiting(id: string) {
  const p = ctx.cockpit.pendingList().find((x: Dict) => x.id === id); if (!p) return null;
  const A = ctx.cockpit.approvals, it = A.itemOf(id, p.v) || {}, from = A.senderOf(id);
  return { v: p.v, at: it.at || (p.meta || {} as Dict).at || 0, from, by: A.nameOf(from), source: it.source };
}
const PHASE: Dict = { 'cho-dung': 'building', 'dang-dung': 'building', 'san-sang': 'ready', loi: 'failed' };
/** How the preview of the waiting draft is doing: { state, error }. */
function previewOf(id: string, user: User) {
  const s = ctx.cockpit.runTextFor(user, `${id}-preview`, ctx.state[`${id}-preview`] || {}), state = s.error ? 'failed' : PHASE[s.phase] || 'building';
  return { state, error: state === 'failed' ? line(s.error, 600) || 'no reason was given' : undefined };
}
/** What stands in spec.json and does less than it seems: said when it differs from the published package, otherwise the change seems to be lost. */
function setInDixi(id: string, spec: any) {
  const now = ctx.cockpit.specOf(id) || {}, out: any[] = [];
  if (spec.heapMb !== undefined && spec.heapMb !== now.heapMb) out.push('"heapMb" in spec.json has no effect. An admin sets the memory of a report in Dixi.');
  if (isLive(id) && spec.title !== undefined && spec.title !== now.title) out.push('"title" in spec.json is only the heading of a page that Dixi draws. It does not rename a published report: change the name in Dixi.');
  return out;
}
/** The published version when it reached Dixi another way although an earlier one came from git: whoever did not pull would undo it. */
function notFromGit(id: string) {
  const r = ctx.REPORTS.find((x: Dict) => x.id === id); if (!r || r.external) return '';
  const { active, items } = ctx.cockpit.versionList(r), n = (v: any) => Number(String(v).slice(1)) || 0, now = items.find((x: Dict) => x.v === active);
  const git = (x: Dict) => !!(x.source && x.source.commit);
  return now && !now.builtin && !git(now) && items.some((x: Dict) => git(x) && n(x.v) < n(active)) ? active : '';
}

/** What the checks found that does not stop a draft, one sentence each. */
const toLookAt = (r: Dict) => [...(r.warnings || []), ...(r.check_the_numbers || []), ...(r.catalog || []).map((c: Dict) => c.what)].filter(Boolean).map((x) => line(plain(x), 400)).slice(0, 12);

/** Two names that are one file on a disk that ignores upper and lower case, or null. */
function twinsOf(names: any) {
  const seen = new Map();
  for (const n of names) { const k = n.toLowerCase(); if (seen.has(k) && seen.get(k) !== n) return [seen.get(k), n]; seen.set(k, n); }
  return null;
}

// ── the three questions ─────────────────────────────────────────────────────────────────────────
function push(call: Dict, a: Dict) {
  const id = idOf(a), source: Dict = (Object.assign({ token: line(call.token.name, 60) || 'no name' }, sourceOf(a.source)) as Source), dry = a.dry_run === true, given = line(a.note, 280);
  if (given && given.length < 10) throw refuse('The note says why the report changes, in at least 10 characters.');
  let note = given || source.message || '';
  if (source.commit && note.length < 10) note = `Commit ${source.commit.slice(0, 7)}${note ? `: ${note}` : ''}`;
  if (!note) throw refuse('There is no commit to take the reason from. Add --note "why the report changes".');
  if (!Array.isArray(a.files)) throw refuse('No files were sent.');
  const twins = twinsOf(a.files.map((f: any) => String((f || {} as Dict).path)));
  if (twins) throw refuse(`${twins.join(' and ')} have the same name except for upper and lower case. Many computers keep only one of them. Rename one.`);
  let spec: Dict = {}; try { spec = JSON.parse(a.files.find((f: Dict) => f.path === 'spec.json').content) || {}; } catch { /* the checks say it */ }
  const ignored = setInDixi(id, Object.assign({}, spec, a.title ? { title: a.title } : {}));
  const old = waiting(id), theirs = !!old && old.from !== String(call.user.email).toLowerCase(), wait = old ? { version: old.v, by: old.by, someone_else: theirs } : undefined, live = isLive(id);
  const pv = old && previewOf(id, call.user); let again = '';
  const check = (rid: string, files: any[], look: any) => {
    const same = ctx.cockpit.samePackage(rid, files), rows = ctx.rls.weakens(rid, '', JSON.parse(files.find((f: Dict) => f.path === 'spec.json').content)), row_rules = rows ? ctx.rls.weakensText(rows) : undefined;
    // A preview that failed is built again by sending the same files again: as a new draft, so that the limits per day count it.
    if (same && same.draft && pv!.state === 'failed' && !dry) again = same.draft;
    else if (same) return { report: rid, state: 'no_change', same_as: same.draft ? 'draft' : 'published', version: same.draft || same.published, preview: same.draft ? pv : undefined, waiting: same.draft ? undefined : wait, set_in_dixi: ignored, row_rules };
    if (dry) return { report: rid, state: 'valid', new_report: !live, waiting: wait, not_from_git: notFromGit(rid) || undefined, set_in_dixi: ignored, row_rules, look_at: toLookAt(look()) };
    if (theirs && a.replace !== true) throw refuse(`Draft ${old.v} by ${old.by} waits for review, and this push would take its place. Publish or discard that draft in Dixi, or push again with --replace.`);
    return null;
  };
  const by = Object.assign({}, call, { via: source.commit ? 'from git' : 'with the dixi command', source, check }), title = line(a.title, 120);
  const behind = notFromGit(id), r = live ? ctx.lib.propose(by, { report: id, files: a.files, note }) : ctx.lib.create(by, { code: id, title, files: a.files, note });
  if (r.state) return r;
  return { report: id, state: 'draft', version: r.version, new_report: !live, replaced: wait, not_from_git: behind || undefined, failed_before: again || undefined, set_in_dixi: ignored,
    row_rules: r.rls_warning ? String(r.rls_warning).split(' Unless the person')[0] : undefined, look_at: toLookAt(r) };
}

function pull(call: any, a: any) {
  const p = ctx.lib.package(call, { report: idOf(a), whole: true }), old = p.draft ? null : waiting(p.report);
  if (!p.editable_through_mcp) throw refuse(`${p.report} holds files that only an admin may send, in Dixi (code that runs on the server). It cannot be kept in git with this command.`);
  return { report: p.report, version: p.version, files: p.files, draft: p.draft ? true : undefined, waiting: old ? { version: old.v, by: old.by } : undefined };
}

async function one(call: Dict, id: string, detail: boolean) {
  const r = ctx.lib.reportOrNew(call, id, 'edit'), live = ctx.REPORTS.find((x: Dict) => x.id === r.id), out: Dict = { report: r.id, title: (live && live.title) || r.title };
  if (live && live.external) return Object.assign(out, { uploaded: true });
  if (live) { const { active, items } = ctx.cockpit.versionList(live), it = items.find((x: Dict) => x.v === active) || {}; out.published = { version: active, at: it.at || 0, source: it.source }; }
  const d = waiting(r.id); if (!d) return out;
  const pv = previewOf(r.id, call.user);
  out.draft = { version: d.v, at: d.at, by: d.by, source: d.source, state: pv.state, error: detail ? pv.error : undefined };
  // Counts and names of people only. The figures stay in Dixi: the log of a CI job has other readers than the report.
  const x = detail && out.draft.state === 'ready' ? await ctx.review.review(r.id, call.user, false).catch(() => null) : null;
  if (x) Object.assign(out.draft, { changes: x.changes.length, can_alter_numbers: x.changes.filter((c: Dict) => c.level === 'second').length, problem: x.error || undefined,
    approval: x.approval.ask ? { state: 'changes requested', by: x.approval.ask.by, reason: line(x.approval.ask.reason, 400) } : x.approval.ok ? { state: 'approved', by: x.approval.ok.by } : { state: x.approval.needed ? 'needs a second person' : 'one person publishes it' } });
  return out;
}
async function status(call: any, a: Dict) {
  if (a.report) return { reports: [await one(call, idOf(a), true)] };
  const ids = [...new Set<any>(ctx.REPORTS.filter((r: Dict) => !r.preview).map((r: Dict) => r.id).concat(ctx.cockpit.pendingList().map((p: Dict) => p.id)))].sort(), out: any[] = [];
  for (const id of ids) { try { const x = await one(call, id, false); if (!x.uploaded) out.push(x); } catch (e) { if (!e.tool) throw e; } }     // not one of theirs
  return { reports: out };
}

/** hidden: an AI that sends a report uses propose_change, which marks the draft as written by an AI. An AI that holds a personal token can still
 *  call these; the reviewer then reads with which token the draft was sent, and never that a person wrote it. */
const tool = (name: string, fn: Fn, description: string): Tool => ({ name, scope: 'edit', fn, title: name, description, hidden: true, inputSchema: { type: 'object' }, annotations: {} as Dict });
const TOOLS: Tool[] = [
  tool('git_push', answered(push), 'Used by the dixi command: { report, title, files, source: { commit, branch, message, url, changed }, note, dry_run, replace }.'),
  tool('git_pull', answered(pull), 'Used by the dixi command: { report }.'),
  tool('git_status', answered(status), 'Used by the dixi command: { report } or nothing.'),
];

function api(req: Req, res: Res, url: URL, user: User) {
  if (url.pathname !== '/_git/dixi.mjs') return false;
  const say = (code: number, text: any, head?: any) => { res.writeHead(code, Object.assign({ 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }, head)); res.end(text); return true; };
  if (req.method !== 'GET') return say(405, 'Method not allowed.', { allow: 'GET' });
  if (!user || ctx.isGuest(user)) return say(403, 'Sign in to download the dixi command.');
  return say(200, fs.readFileSync(path.join(__dirname, 'dixi.mjs')), { 'content-type': 'text/javascript; charset=utf-8', 'content-disposition': 'attachment; filename="dixi.mjs"' });
}

export { init, api, TOOLS, sourceOf as _source, plain as _plain };
