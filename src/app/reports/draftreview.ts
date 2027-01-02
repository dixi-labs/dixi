// draftreview.ts — what somebody sees before a draft is published: why it was sent, what it changes, which numbers move, and who has to approve it
// (the approvals design notes). The rules are pure and live in changereview.js; who may approve is in cockpit-core/approvals.js.
//
// The figures are compared once, right after the preview is built, in a process of its own (change-numbers.mjs), and kept next to the preview until
// either report file changes. The source is not asked again.
//
// Who sees what: people who can edit the report get the list of changes (it quotes SQL). The figures only if no row rule limits them.

import type { Dict, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import { spawn } from 'node:child_process';
import children = require('../lib/children.js');
import { mail } from '../lib/http-util.js';
import appspec = require('./appspec.js');

const MAX_MB = Number(process.env.DIXI_COMPARE_MAX_MB) || 80, TIMEOUT_MS = Number(process.env.DIXI_COMPARE_TIMEOUT_MS) || 60000, HEAP_MB = 1200, FORMAT = 1;
let ctx: any = null;            // { WORK, ROOT, REPORTS, state, cockpit, sources, rls, childEnv, note, isAdmin, mayPublish }
const init = (c: any) => { ctx = c; read.clear(); };
const previewOf = (id: string) => ctx.REPORTS.find((r: Dict) => r.id === `${id}-preview`);

// ── what the draft changes ──────────────────────────────────────────────────────────────────────
const read = new Map();    // report id → { key, … }: the packages of one draft and one published version do not change
/** → { key, draft, base, isNew, converted, changes, level, reasons, a, b } or null when no draft waits. */
function found(id: string) {
  const A = ctx.cockpit.approvals, draft = A.draftKey(id), r = previewOf(id); if (!draft || !r) return null;
  const base = A.baseKey(id), key = `${draft}|${base}`, had = read.get(id);
  if (had && had.key === key) return had;
  const now = ctx.REPORTS.find((x: Dict) => x.id === id), o: Dict = { key, draft, base, isNew: !now, converted: !!(now && (now.external || !now.dir)), changes: null, level: 'second', reasons: [] as any[], error: '' };
  if (o.isNew) o.level = 'one';                                            // nobody relies on its numbers yet
  else if (o.converted) o.reasons.push({ kind: 'converted', name: '' });
  else {
    try {
      Object.assign(o, ctx.sources.draftChanges(id));                      // { changes, a, b }
      const heavy = o.changes.filter((c: Dict) => c.level === 'second');
      o.level = heavy.length ? 'second' : 'one';
      o.reasons = heavy.slice(0, 40).map((c: Dict) => ({ kind: c.kind, name: c.name, field: c.field }));
    } catch (e) { o.error = `The two versions could not be compared: ${e.message}`; o.reasons.push({ kind: 'unreadable', name: '' }); }
  }
  // An error may be over in a minute (a package that is still being fetched): it is not kept.
  if (!o.error) read.set(id, o);
  return o;
}

// ── the figures ─────────────────────────────────────────────────────────────────────────────────
const none = (why: string) => ({ none: why });
const numbersFile = (id: string) => path.join(ctx.WORK, `${id}-preview`, 'numbers.json');
const stamp = (f: any) => { const s = fs.statSync(f); return [path.basename(f), s.mtimeMs, s.size].join(':'); };
/** The two files, or the reason why there is nothing to compare. */
function filesOf(id: string, f: Dict): Dict {
  const pid = `${id}-preview`, s = ctx.state[pid] || {}, C = ctx.cockpit;
  if (f.isNew) return none('This report is new, so there are no published numbers to compare with.');
  if (withoutData(id, f.draft.split('@')[0])) return none('This app has no data source, so there are no numbers to compare.');
  if (f.converted) return none('The published report is an uploaded file, so its numbers cannot be compared.');
  if (f.error) return none(f.error);
  if (s.error || s.phase === 'loi') return none('The preview failed.');
  const [a, b] = [C.activePath(id), C.activePath(pid)];
  if (s.phase !== 'san-sang' || !b || !fs.existsSync(b)) return Object.assign(none('The preview is not ready.'), { wait: true });
  if (!a || !fs.existsSync(a)) return none('The published report has no data yet.');
  const mb = Math.max(...[a, b].map((x) => fs.statSync(x).size)) / 1048576;
  if (mb > MAX_MB) return none(`Numbers were not compared: a report file is ${Math.round(mb)} MB, and the limit is ${MAX_MB} MB.`);
  const readAt = (x: string) => { const k = C.activePeriod(x), p = C.listPeriods(x).find((y: Dict) => y.date === k), i = C.periodInfo(x, k); return Date.parse((i && i.readAt) || '') || (p && p.at) || 0; };
  return { a, b, readAt: [readAt(id), readAt(pid)], key: [FORMAT, f.key, stamp(a), stamp(b)].join('|') };
}
/** The figures that are already there, without waiting: a result, or { wait } while they are being compared. */
function numbersNow(id: string) {
  const f = found(id); if (!f) return null;
  const x = filesOf(id, f); if (x.none) return x;
  try { const had = JSON.parse(fs.readFileSync(numbersFile(id), 'utf8')); if (had.key === x.key) return had.result; } catch { /* not compared yet */ }
  return { none: 'The numbers are being compared.', wait: true };
}
const running = new Map();                                                 // report id → { key, work }
let line = Promise.resolve();                                              // one comparison at a time: each may take a gigabyte
/** The same, compared first when needed. */
function numbers(id: string) {
  const now = numbersNow(id); if (!now || !now.wait) return Promise.resolve(now);
  const f = found(id), x = filesOf(id, f); if (x.none) return Promise.resolve(x);
  const had = running.get(id); if (had && had.key === x.key) return had.work;
  const work = line.then(() => compare(id, f, x)).then((result) => {
    try { if (!result.again && previewOf(id)) fs.writeFileSync(numbersFile(id), JSON.stringify({ key: x.key, result })); } catch (e) { ctx.note(id, `the comparison of the numbers could not be kept: ${e.message}`); }
    return result;
  }).finally(() => { if ((running.get(id) || {} as Dict).work === work) running.delete(id); });
  line = work.catch(() => {});
  running.set(id, { key: x.key, work });
  return work;
}
function compare(id: string, f: Dict, x: any) {
  return children.background(() => children.run(children.COMPARE, () => new Promise<any>((done) => {
    // Published or withdrawn while this waited for its turn: there is nothing left to compare.
    if (!fs.existsSync(x.a) || !fs.existsSync(x.b)) return done(Object.assign(none('The draft is no longer there.'), { again: true }));
    let out = '', err = '', late = false;
    const stop = (why: string, again?: any) => { ctx.note(`${id}-preview`, `numbers not compared: ${why}${err ? ` · ${err.trim().split('\n').pop()!.slice(0, 200)}` : ''}`); done(Object.assign(none(`Numbers were not compared: ${why}.`), again ? { again: true } : {})); };
    const p = spawn(process.execPath, [path.join(ctx.ROOT, 'reports', 'change-numbers.mjs')], { cwd: ctx.ROOT, env: ctx.childEnv({}, HEAP_MB), stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { late = true; p.kill('SIGKILL'); }, TIMEOUT_MS);
    p.stdout.on('data', (b) => { out += b; if (out.length > 5e6) p.kill('SIGKILL'); });
    p.stderr.on('data', (b) => { err = (err + b).slice(-4000); });
    p.stdin.on('error', () => { /* it ended before reading: «close» says why */ });
    p.on('error', (e) => { clearTimeout(timer); stop(`the comparison could not start (${e.message})`, true); });
    p.on('close', (code, signal) => {
      clearTimeout(timer);
      if (late) return stop(`it took longer than ${Math.round(TIMEOUT_MS / 1000)} seconds`);
      if (code !== 0) return stop(signal === 'SIGABRT' || /heap out of memory/i.test(err) ? 'the data is too large' : 'the data of the report could not be read');
      try { done(JSON.parse(out.trim().split('\n').pop()!)); } catch { stop('the result could not be read', true); }
    });
    p.stdin.end(JSON.stringify({ a: { file: x.a, spec: f.a.spec, readAt: x.readAt[0] }, b: { file: x.b, spec: f.b.spec, readAt: x.readAt[1] }, changes: f.changes }));
  })));
}
/** Right after a preview is built, so that the answer is usually there before anyone presses Publish. */
function afterPreview(r: Dict) {
  if (!r || !r.preview) return;
  const id = r.id.replace(/-preview$/, '');
  try { ctx.cockpit.tellDraft(id); } catch (e) { ctx.note(r.id, `the admins were not told: ${e.message}`); }
  Promise.resolve().then(() => numbers(id)).catch((e) => ctx.note(r.id, `numbers not compared: ${e.message}`));
}

// ── for one person ──────────────────────────────────────────────────────────────────────────────
const seesAll = (user: User, id: string) => !(ctx.rls && ctx.rls.isOn(id) && ctx.rls.scopeFor(user, id));
const ROUTE_NOTE = /^(uploaded from browser|uploaded via api|tải từ trình duyệt|tải qua api|via AI \(".*"\))$/i;
/** The words of the sender, apart from what Dixi wrote in front of them. */
function whyOf(it: any) {
  const raw = String((it || {} as Dict).note || '').trim(), ai = /^via AI\b/.test(raw);
  return { why: ROUTE_NOTE.test(raw) ? '' : raw.replace(/^via AI: /, ''), ai };
}
/** What a new report reads: nobody has looked at its SQL yet, so whoever publishes it can do that here. */
function readsOf(id: string, v: any) {
  try {
    const dir = ctx.cockpit.pkgDirFor(id, v), spec = JSON.parse(fs.readFileSync(path.join(dir, 'spec.json'), 'utf8').replace(/^\uFEFF/, ''));
    const rows = Object.keys(spec.detail || {}).map((k) => ({ label: `Detail table: ${spec.detail[k].title || k}`, connection: spec.detail[k].connection, file: spec.detail[k].file }));
    return (spec.queries || []).concat(rows).map((q: Dict) => ({ query: String(q.label || ''), connection: String(q.connection || ''),
      text: (q.file ? fs.readFileSync(path.join(dir, path.normalize(q.file)), 'utf8') : [q.url, q.spreadsheetId, q.path, q.range].filter(Boolean).join('\n')).slice(0, 20000) }));
  } catch { return []; }
}
/** The draft is an app that is only its page: Dixi knows nothing about the figures in it, and whoever publishes it should hear that. */
function withoutData(id: string, v: any) {
  try { return appspec.noQueries(JSON.parse(fs.readFileSync(path.join(ctx.cockpit.pkgDirFor(id, v), 'spec.json'), 'utf8').replace(/^\uFEFF/, ''))); } catch { return false; }
}
/** Everything the person may see about the waiting draft; the figures come from `figures`. */
function assemble(id: string, user: User, f: Dict, figures: any) {
  const A = ctx.cockpit.approvals, v = f.draft.split('@')[0], it = A.itemOf(id, v) || {}, w = whyOf(it), sender = A.senderOf(id), on = A.isOn(), said = A.answers(id), me = mail(user.email);
  const out = ctx.cockpit.outsideOf(`${id}-preview`);                       // a draft is always closed; some open up when they are published
  const second = on && f.level === 'second', mine = me === sender;
  return {
    id, v, base: f.base.split('@')[0], seen: { v: f.draft, base: f.base }, at: it.at || 0, sender: A.nameOf(sender), ai: w.ai, why: w.why, whyBy: it.noteBy && it.noteBy !== sender ? A.nameOf(it.noteBy) : '',
    isNew: f.isNew, reads: f.isNew ? readsOf(id, v) : undefined, noData: withoutData(id, v) || undefined, blocked: out.addresses, opensLater: (out.addresses.length && !out.later) || undefined, converted: f.converted, error: f.error, level: f.level, changes: f.changes || [],
    numbers: seesAll(user, id) ? figures : none('Numbers are not shown because row-level security limits the rows you can see.'),
    approval: { on, needed: second && !said.ok, mine, mayApprove: on && A.mayApprove(user, id), mayPublish: ctx.mayPublish(user, id),
      ok: said.ok ? { by: A.nameOf(said.ok.by), at: said.ok.at } : null, ask: on && said.ask ? { by: A.nameOf(said.ask.by), at: said.ask.at, reason: said.ask.reason } : null,
      who: second && !said.ok ? A.approvers(id).emails.filter((e: any) => e !== sender).map(A.nameOf).slice(0, 8) : [] },
    source: it.source,                                                       // sent with the git command: which token, which commit
    whyFrom: it.noteBy ? '' : w.ai ? 'ai' : !it.source ? '' : it.source.commit && w.why === it.source.message ? 'commit' : 'token',      // '' = a person typed it in Dixi
  };
}
/** wait: compare the figures first when they are not there yet. */
async function review(id: string, user: User, wait: boolean) {
  const f = found(id); if (!f) return null;
  const figures = seesAll(user, id) ? (wait ? await numbers(id) : numbersNow(id)) : null;
  const now = found(id); if (!now) return null;                           // another draft may have arrived in the meantime
  return assemble(id, user, now, now.key === f.key ? figures : numbersNow(id));
}
/** One word for the list of drafts: '' | 'you' | 'other' | 'approved' | 'changes'. */
function badge(id: string, user: User) {
  const A = ctx.cockpit.approvals; if (!A.isOn()) return '';
  const f = found(id); if (!f) return '';
  const said = A.answers(id); if (said.ask) return 'changes';
  if (f.level !== 'second') return '';
  return said.ok ? 'approved' : A.mayApprove(user, id) ? 'you' : 'other';
}
/** What an approval or a publication keeps: the reasons for its level and the figures as they were shown. */
function record(id: string) {
  const f = found(id); if (!f) return null;
  const n = numbersNow(id) || {}, short = n.none ? { none: n.none } : Object.assign({}, n, { rows: n.rows.slice(0, 20), other: n.other.slice(0, 20) });
  return { base: f.base, level: f.level, reasons: f.reasons, numbers: short };
}
/** null when the draft is the one the person looked at. A page opened before this check existed sends nothing: refused only when approvals are on. */
function moved(id: string, seen: Dict) {
  const A = ctx.cockpit.approvals, is = (given: string, key: string) => given === key || given === key.split('@')[0], sent = seen && (seen.v !== undefined || seen.base !== undefined);
  if (!sent) return A.isOn() ? 'Reload the page and review the draft again.' : null;
  return is(String(seen.v || ''), A.draftKey(id)) && is(String(seen.base || ''), A.baseKey(id)) ? null : 'The draft changed while you were reviewing it. Open it again.';
}

function api(req: Req, res: Res, url: URL, user: User) {
  if (req.method !== 'GET' || url.pathname !== '/_draft_review') return false;
  const json = (code: number, o: any) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); return true; };
  const id = String(url.searchParams.get('id') || '').toLowerCase().replace(/-preview$/, '');
  if (!previewOf(id) || !ctx.cockpit.canView(user, id)) return json(404, { error: 'No draft with that code.' });
  if (!ctx.cockpit.canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
  review(id, user, url.searchParams.get('wait') !== '0').then((x) => (x ? json(200, x) : json(404, { error: 'No draft is waiting.' }))).catch((e) => json(500, { error: `The changes could not be read: ${e.message}` }));
  return true;
}

export = { init, api, afterPreview, review, badge, record, moved, level: (id: string) => (found(id) || {} as Dict).level, seesAll };
