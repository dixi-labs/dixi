// cockpit-core/packages.ts — the code of a report: receiving an uploaded package, its versions, which one is in use, and fetching
// packages back from the store.

import type { Dict, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import { isDeepStrictEqual } from 'node:util';
import { ctx, books, writeJson, versionsFile } from './books.js';
import DETAIL = require('../query/detail.js');
import { mail } from '../lib/http-util.js';
import { setPending, inTrash } from './library.js';
import { canEdit, mayDraft } from './access.js';

// Uploading a prebuilt copy: the pod gateway blocks ~1 MB per request, so it must be chunked.
const CHUNK_MAX = 1024 * 1024;              // cap for ONE chunk reaching the app (client sends ~800 KB)
const UPLOAD_MAX = 48 * 1024 * 1024;        // cap for the whole COMPRESSED package
const UPLOAD_MAX_RAW = 80 * 1024 * 1024;    // cap after decompression — blocks zip bombs
const uploadsDir = () => path.join(ctx.WORK, '_uploads');
// Can people with edit access upload / activate PACKAGES (code running on the server)? Default no — admins only.
const EDITOR_PKG = process.env.DIXI_EDITOR_PACKAGES === '1';
const pkgDirFor = (id: string, v: string) => pkgStore(id, v);
const pkgBookName = (id: string, v: string) => `packages/${id}/${v}.json`;
/** Fetch a package from the store to the pod disk. Returns true if the package is usable afterwards. */
async function restorePkg(id: string, v: string) {
  const dir = pkgDirFor(id, v);
  if (fs.existsSync(path.join(dir, 'spec.json'))) return true;
  if (!(ctx.store && ctx.store.getBook)) return false;
  try {
    const pkg = await ctx.store.getBook(pkgBookName(id, v));
    if (!pkg || !Array.isArray(pkg.files)) return false;
    for (const f of pkg.files) {
      const dst = path.join(dir, f.path);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(dst, f.content, 'utf8');
    }
    console.log(`[cockpit] fetched package ${id}/${v} from the store: ${pkg.files.length} files`);
    return fs.existsSync(path.join(dir, 'spec.json'));
  } catch (e) {
    console.log(`[cockpit] fetching package ${id}/${v} FAILED: ${e.message}`);
    return false;
  }
}

// ── package versions ─────────────────────────────────────────────────────────
const pkgStore = (id: string, v: string) => path.join(books.DATA, 'pkg', id, v);

/** Accept a freshly uploaded package: check it, rename views, record the version, store it, build a preview.
 *  Shared by the browser path (/_upload_pkg) and the API path (/_preview) — one rule set, one place to fix.
 *  Returns { error } if the package is invalid, otherwise { id, version, preview, files, title }. */
function receivePackage(id: string, files: any[], o: Dict): Dict {
  const problem = ctx.checkPackage(files);
  if (problem) return { error: problem };
  const stored = files.map((f: Dict) => ({ path: f.path, content: /\.(mjs|json)$/.test(f.path) ? ctx.applyRenames(f.content) : f.content }));
  let spec: Dict = {};
  try { spec = JSON.parse(stored.filter((f: Dict) => f.path === 'spec.json')[0].content.replace(new RegExp('^' + BOM), '')); } catch (e) { /* optional */ }
  if (o.closed && strangeRows(id, spec, stored)) return { error: 'A detail table ("detail" in spec.json) can be added or changed only in Dashboard Builder. Keep the ones of this report as they are, with their queries/*.sql files.' };
  const specVersion = String(spec.version || '');
  const name = String(o.title || spec.title || id).slice(0, 120);
  // Change description. The two strings below are PATH labels the app fills in itself when nobody
  // typed anything, not descriptions — treat them as empty. The API path (/_preview)
  // has no description box, so allow declaring it in spec.json: `note` or `changelog`.
  const userNote = String(o.note || '').trim();
  const isRouteNote = ROUTE_NOTES.indexOf(userNote.toLowerCase()) >= 0;
  const noteText = (!isRouteNote && userNote) || String(spec.note || spec.changelog || '').trim() || userNote;
  const v = registerVersion(id, stored, { by: o.by, specVersion, note: noteText, source: o.source, closed: o.closed });
  // The package sits on the pod's temp disk; if not stored on the store, the next startup loses it all.
  if (ctx.store && ctx.store.putBook) ctx.store.putBook(pkgBookName(id, v), { files: stored, title: name, at: Date.now(), by: o.by });
  const meta = { by: o.by, at: Date.now(), version: specVersion || v, files: stored.length };
  // Memory for the build process: the package AUTHOR knows how heavy it is, so let it be declared in
  // spec.json. Capped at 2500 MB — the pod has 4 GB, over-declaring kills the whole app, not just this package.
  const heap = Math.max(0, Math.min(2500, Number(o.heapMb || spec.heapMb) || 0));
  const pid = openDraft(id, { v, title: name, heapMb: heap, moi: !ctx.state[id], meta });
  const weakens = ctx.rls && ctx.rls.weakens(id, pkgDirFor(id, v));
  return { id, version: v, preview: pid, files: stored.length, title: name, ...(weakens ? { rls_warning: ctx.rls.weakensText(weakens) } : {}) };
}

/** A detail table asks the source again whenever somebody reads it, with the account of the connection. An AI or a token may leave the ones
 *  that are there, letter by letter, or take them out. */
function strangeRows(id: string, spec: Dict, files: Dict[]): boolean {
  const text = (f: string) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  const was = [(books.versions[id] || {} as Dict).active, (books.pendingPkg[id] || {} as Dict).v].filter((v) => v && v !== 'src').map((v) => {
    const dir = pkgDirFor(id, v); let s = null; try { s = JSON.parse(text(path.join(dir, 'spec.json'))); } catch { /* not on this disk */ }
    return { spec: s, read: (f: string) => text(path.join(dir, path.normalize(f))) };
  });
  return DETAIL.moved(spec, (f) => String((files.find((x) => x.path === f) || {} as Dict).content), was);
}

/** Why this person may not send a draft under this code ('' = they may). For the ways that accept no code for the server: an AI
 *  assistant, an answer pasted from a chat, a dashboard. */
function draftRefused(user: User, id: string) {
  if (ctx.isAdmin(user)) return '';
  if (ctx.state[id]) return canEdit(user, id) ? '' : `You need Editor access on ${id} to do this.`;
  if (!mayDraft(user)) return 'Only an admin, or a person who can edit at least one report, can create a new report. Ask an admin for Editor access.';
  if (books.pendingPkg[id]) return canEdit(user, id) ? '' : `Code ${id.toUpperCase()} is already used by a draft that waits for an admin. Pick another code.`;
  // Access, versions and row rules are kept under the code. A code somebody else used would bring their readers along, or show their files.
  const past = ((books.versions[id] || {} as Dict).items || []).some((x: Dict) => x.pub !== false || mail(x.by) !== mail(user.email));
  return past || inTrash(id) || books.grantBook[id] || books.acl[id] ? `Code ${id.toUpperCase()} was used by another report before. Pick another code.` : '';
}

/** The preview of a new report is ready and an Editor sent it: the admins are told, once per draft. Without SMTP it waits in Drafts. */
function tellDraft(id: string) {
  const p = books.pendingPkg[id];
  if (!p || !p.moi || p.told || !p.owner || !ctx.notifyMail || ctx.isAdmin({ email: p.owner })) return;
  setPending(id, Object.assign({}, p, { told: true }));
  const note = String((((books.versions[id] || {} as Dict).items || []).find((x: Dict) => x.v === p.v) || {} as Dict).note || '').replace(/^via AI: /, '').slice(0, 300);
  ctx.notifyMail((ctx.ADMINS || []).concat(books.addedAdmins), { subject: `New report to review: ${p.title}`, button: 'Open the drafts', path: '#drafts',
    lines: [`${p.owner} sent a new report as a draft: ${p.title}.`, note ? `Why: ${note}` : '', 'Only the sender and the admins can open it. Review it, then publish or discard it.'] });
}

/** The version that already holds exactly these files: { draft: v } (it waits), { published: v } (readers have it) or null.
 *  Line endings and the layout of spec.json do not count: Dixi writes that file again when it receives it. The order of names inside a
 *  block does (readers see columns in it), only not at the top level, where Dixi moves "heapMb". */
function sameAs(id: string, files: any[]) {
  const text = (s: string) => String(s).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const sameSpec = (a: Dict, b: Dict) => { const k = Object.keys(a).sort(); return isDeepStrictEqual(k, Object.keys(b).sort()) && k.every((x) => JSON.stringify(a[x]) === JSON.stringify(b[x])); };
  const equal = (dir: any) => {
    if (!dir) return false;
    const have = fs.readdirSync(dir, { recursive: true }).map((f) => String(f).replace(/\\/g, '/')).filter((f) => fs.statSync(path.join(dir, f)).isFile());
    return have.length === files.length && files.every((f: Dict) => {
      if (!have.includes(f.path)) return false;
      const a = text(fs.readFileSync(path.join(dir, f.path), 'utf8')), b = text(f.content);
      try { return a === b || (f.path === 'spec.json' && sameSpec(JSON.parse(a), JSON.parse(ctx.applyRenames(b)))); } catch { return false; }
    });
  };
  const draft = (books.pendingPkg[id] || {} as Dict).v, now = ctx.state[id] ? (books.versions[id] || {} as Dict).active : '';
  if (draft && equal(pkgDirWith(id, draft, null))) return { draft };
  return now && now !== 'src' && equal(activePkgDir({ id })) ? { published: now } : null;
}

/** Build the preview of one version and make it the draft that waits for Publish. The draft it replaces was not published. */
function openDraft(id: string, entry: Dict) {
  const old = books.pendingPkg[id];
  if (old && old.v !== entry.v) markNever(id, old.v);
  const it = ((books.versions[id] || {} as Dict).items || []).find((x: Dict) => x.v === entry.v);
  if (it && it.ok) { delete it.ok; writeJson(versionsFile(), books.versions); }        // opened again as a draft: it is looked at again
  const pid = ctx.previewFromPkg(id, entry.title, pkgDirFor(id, entry.v), entry.meta, entry.heapMb);   // the preview runs at the package's declared level
  // The owner of a new report is whoever sent it first, also when somebody else corrects it. told = the admins got their mail (tellDraft).
  const first = old && old.moi ? old : null;
  setPending(id, entry.moi ? Object.assign({ owner: (first && first.owner) || mail(entry.meta.by) }, first && first.told ? { told: true } : {}, entry) : entry);
  return pid;
}
/** A version that is not published can only reach readers as a draft somebody reviews: build its preview again. → { error } | { preview } */
async function draftFromVersion(id: string, v: string, by: any) {
  const it = ((books.versions[id] || {} as Dict).items || []).find((x: Dict) => x.v === v);
  if (!it) return { error: 'Version not found.' };
  if (!(await restorePkg(id, v))) return { error: 'Package file is missing and cannot be restored.' };
  let spec: Dict = {};
  try { spec = JSON.parse(fs.readFileSync(path.join(pkgDirFor(id, v), 'spec.json'), 'utf8').replace(new RegExp('^' + BOM), '')); } catch (e) { return { error: `Could not read package: ${e.message}` }; }
  const heap = Math.max(0, Math.min(2500, Number(spec.heapMb) || 0));
  const now = ctx.REPORTS.find((r: Dict) => r.id === id), title = String((now && now.title) || spec.title || id).slice(0, 120);
  const pid = openDraft(id, { v, title, heapMb: heap, moi: !ctx.state[id], meta: { by, at: Date.now(), version: it.specVersion || v, files: it.files } });
  ctx.note(id, `${by} opened version ${v} as a draft`);
  return { preview: pid };
}

// Labels the app fills in when the uploader wrote nothing. Kept lower-case for comparison.
const ROUTE_NOTES = ['uploaded from browser', 'uploaded via api', 'tải từ trình duyệt', 'tải qua api'];

/** Edit the change description of ONE code version already in the ledger. Used for versions uploaded before
 *  the description box existed, and for the API path which has no place to enter it. */
function setNote(id: string, v: string, s: string, by: any) {
  const dropped = books.versions[id];
  if (!dropped) return 'This report has no version history.';
  const it = (dropped.items || []).find((x: Dict) => x.v === v);
  if (!it) return 'Version not found.';
  it.note = String(s || '').trim().slice(0, 300);
  if (by) it.noteBy = String(by).trim().toLowerCase();
  writeJson(versionsFile(), books.versions);
  return null;
}

/** Record a freshly uploaded package as a new version. files = [{path, content}] already checked by server.js. */
function registerVersion(id: string, files: any, meta: Dict) {
  if (!books.versions[id]) books.versions[id] = { active: 'src', items: [] as any[] };
  const n = books.versions[id].items.reduce((m: number, it: Dict) => Math.max(m, Number(String(it.v).replace(/^v/, '')) || 0), 0) + 1;
  const v = `v${n}`;
  const dir = pkgStore(id, v);
  fs.rmSync(dir, { recursive: true, force: true });
  for (const f of files) {
    const dst = path.join(dir, f.path);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, f.content, 'utf8');
  }
  books.versions[id].items.unshift({
    v, dir, at: Date.now(), by: String(meta.by || ''), files: files.length,
    specVersion: String(meta.specVersion || ''), note: String(meta.note || '').slice(0, 300), pub: false,
    ...(meta.source ? { source: meta.source } : {}),            // sent with the git command: which token, which commit (gitpush.js)
    ...(meta.closed ? { closed: true } : {}),                   // sent by an AI or a token: its page may not talk to other addresses (closedVersion)
  });
  prune(id, v);
  writeJson(versionsFile(), books.versions);
  return v;
}
/** Was this version sent by an AI or a token, and not uploaded by a person in Dixi? Then its page may not talk to other addresses (lib/appnet.ts).
 *  Only what was sent since 01.01.2027 is marked: a report that was already published then keeps the fonts and pictures it loads from the web.
 *  A draft that waited at that moment is known by its note, and marked when it is published. */
const closedItem = (it: any): boolean => !!it && (!!it.closed || (it.pub === false && (!!it.source || /^via AI: /.test(String(it.note || '')))));
/** The same for version `v` of a report, or for the one in use. */
function closedVersion(id: string, v?: string): boolean {
  const s = books.versions[id];
  return !!s && closedItem((s.items || []).find((x: Dict) => x.v === (v || s.active)));
}
// ── published or not ─────────────────────────────────────────────────────────
// `pub` of a version: { at, by } once it was published, false while it never was, absent on a version from before 23.12.2026.
function publishedState(id: string, v: string) {
  const s = books.versions[id] || { active: 'src', items: [] as any[] };
  if (v === 'src' || v === s.active) return 'published';
  const it = (s.items || []).find((x: Dict) => x.v === v);
  if (it && it.pub) return 'published';
  if ((it && it.pub === false) || (books.pendingPkg[id] || {} as Dict).v === v) return 'never';
  return 'unknown';
}
/** A draft that is replaced or discarded: from now on it is known that nobody published it. */
function markNever(id: string, v: any) {
  const s = books.versions[id], it = s && (s.items || []).find((x: Dict) => x.v === v);
  if (!it || it.pub !== undefined || s.active === v) return;
  it.pub = false;
  writeJson(versionsFile(), books.versions);
}
const KEEP_VERSIONS = 20;
/** At most KEEP_VERSIONS in the book. Gone first: the oldest drafts nobody published, then versions from before `pub` existed, then the
 *  oldest published ones. The version in use, the draft that waits and `newest` always stay: dropping the one in use made the
 *  next refresh run the package of the first publication, with the old numbers and no warning (found 23.12.2026). */
function prune(id: string, newest: string) {
  const s = books.versions[id], draft = (books.pendingPkg[id] || {} as Dict).v;
  const rank = { never: 0, unknown: 1, published: 2 };
  const free = s.items.filter((x: Dict) => x.v !== s.active && x.v !== draft && x.v !== newest).reverse()      // oldest first
    .map((x: Dict) => ({ v: x.v, k: rank[publishedState(id, x.v)] })).sort((a: Dict, b: Dict) => a.k - b.k);
  const gone = new Set<any>(free.slice(0, Math.max(0, s.items.length - KEEP_VERSIONS)).map((x: Dict) => x.v));
  if (gone.size) s.items = s.items.filter((x: Dict) => !gone.has(x.v));
}
function versionList(r: Dict) {
  const v = books.versions[r.id] || { active: 'src', items: [] as any[] };
  const src = { v: 'src', at: 0, by: '', files: 0, specVersion: specVersionOf(path.join(ctx.ROOT, r.dir)), note: 'Built-in package', used: 'published', dir: path.join(ctx.ROOT, r.dir), builtin: true };
  // The figures kept with a version are for people who see every row: only /_reportsources/diff hands them out.
  const bare = (o: any) => (o ? Object.assign({}, o, { numbers: undefined }) : undefined);
  const items = v.items.map((it: Dict) => Object.assign({}, it, { ok: bare(it.ok), review: bare(it.review), used: publishedState(r.id, it.v), missing: !fs.existsSync(path.join(it.dir, 'spec.json')) }));
  return { active: v.active, items: [src].concat(items) };
}
const BOM = String.fromCharCode(0xFEFF);
function specVersionOf(dir: string) {
  try {
    const raw = fs.readFileSync(path.join(dir, 'spec.json'), 'utf8');
    return String(JSON.parse(raw.charAt(0) === BOM ? raw.slice(1) : raw).version || '');
  } catch { return ''; }
}
/** Package path on the pod disk, looked up TWO ways. `it.dir` in the ledger is the path of
 *  the pod that wrote it, but the version ledger lives on the store and outlives the pod — changing DATA_DIR once
 *  makes it point wrong. restorePkg always writes to the RECOMPUTED path, so recompute first. */
function pkgDirWith(id: string, v: any, it: any) {
  const newDir = pkgDirFor(id, v);
  if (fs.existsSync(path.join(newDir, 'spec.json'))) return newDir;
  if (it && it.dir && fs.existsSync(path.join(it.dir, 'spec.json'))) return it.dir;
  return '';
}

/** The folder of the version in use. '' = the package in the app source, or the version in use is not on disk: lostVersion() tells
 *  the two apart, and whoever would calculate with it must ask. The choice in the ledger is never cleared here. */
function activePkgDir(r: Dict) {
  const v = books.versions[r.id];
  if (!v || !v.active || v.active === 'src') return '';
  return pkgDirWith(r.id, v.active, (v.items || []).find((x: Dict) => x.v === v.active));
}
/** The version in use when its package is not on disk, else ''. Until 23.12.2026 such a report was refreshed with the package of its
 *  first publication: old formulas under a new date. */
function lostVersion(id: string) {
  const v = books.versions[id];
  return v && v.active && v.active !== 'src' && !activePkgDir({ id }) ? v.active : '';
}
/** The folder a report is calculated from. Throws instead of handing out another version. */
function packageOf(r: Dict) {
  const lost = lostVersion(r.id);
  if (lost) throw new Error(`The package of version ${lost}, which is in use, is not available. Publish the report again, or choose another version in History.`);
  return activePkgDir(r) || (path.isAbsolute(r.dir) ? r.dir : path.join(ctx.ROOT, r.dir));
}
/** The same for a refresh, which can wait for the package to come back from the store. */
async function packageForBuild(r: Dict) {
  const lost = lostVersion(r.id);
  if (lost) await restorePkg(r.id, lost);
  return packageOf(r);
}

/** Pick a version as the official package. If the package is not on the pod disk, FETCH IT FROM THE STORE,
 *  do not refuse: the pod disk is wiped on every deploy, while the package is still on the store. Before
 *  27.11.2026 this returned «Version no longer on disk» outright, so after every deploy
 *  no package could be re-selected — even though restorePkg already existed and was used for previews. */
async function activateVersion(id: string, v: string, by: any) {
  if (!books.versions[id]) return 'This report has no version history.';
  if (v !== 'src') {
    const it = (books.versions[id].items || []).find((x: Dict) => x.v === v);
    if (!it) return 'Version not found.';
    if (!pkgDirWith(id, v, it) && !(await restorePkg(id, v))) {
      return 'Package file is missing and cannot be restored.';
    }
  }
  const items = books.versions[id].items || [], now = items.find((x: Dict) => x.v === books.versions[id].active), next = items.find((x: Dict) => x.v === v);
  if (now && !now.pub) now.pub = { at: 0, by: '' };                 // readers had it: published, whoever did it and whenever
  if (closedItem(next)) next.closed = true;
  if (next && !next.pub) next.pub = { at: Date.now(), by: String(by || '') };
  books.versions[id].active = v;
  writeJson(versionsFile(), books.versions);
  ctx.note(id, `activated package ${v} — the next build will use it`);
  return null;
}

/** Permanently delete ONE code version: from the ledger, from the pod disk, and from the store.
 *  Deleting the active version is not allowed (pick another one first), nor is deleting the package in the app
 *  source — that package ships with every deploy, deleting it here would have no effect. */
async function deleteVersion(id: string, v: string) {
  const s = books.versions[id];
  if (!s) return 'This report has no version history.';
  if (!v || v === 'src') return 'The built-in package cannot be deleted.';
  if (s.active === v) return 'This version is in use. Switch to another version first.';
  const it = (s.items || []).find((x: Dict) => x.v === v);
  if (!it) return 'Version not found.';
  s.items = s.items.filter((x: Dict) => x.v !== v);
  writeJson(versionsFile(), books.versions);
  for (const d of [pkgStore(id, v), it.dir]) {
    if (!d) continue;
    try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* temp disk, no matter */ }
  }
  // Delete on the store too, otherwise the next startup can still fetch it back while the ledger has lost the entry.
  if (ctx.store && ctx.store.delBook) await ctx.store.delBook(pkgBookName(id, v));
  ctx.note(id, `deleted code version ${v}${it.specVersion ? ` (${it.specVersion})` : ''}`);
  return null;
}

/** At startup: fetch each report's SELECTED package from the store to the pod disk.
 *  The old restore loop (server.js) only covered previews awaiting activation, so the official
 *  package was never fetched: the first scheduled build after every deploy
 *  silently ran with the package in the app source. Not a missing button — a whole missing
 *  loop. Measured 27.11.2026: a report had v1 selected, v1 was not on disk, the 09:30 run the next day would
 *  have used a package two versions older than the one picked, with nothing shown on the cockpit. */
async function restoreActivePkgs() {
  const taken: any[] = [], missing: any[] = [];
  for (const id of Object.keys(books.versions)) {
    const v = books.versions[id];
    if (!v || !v.active || v.active === 'src') continue;
    const it = (v.items || []).find((x: Dict) => x.v === v.active);
    if (!pkgDirWith(id, v.active, it)) (await restorePkg(id, v.active) ? taken : missing).push({ id, v: v.active });
    // Twenty newer drafts used to push the version in use out of the book. Its files are still here: put the line back.
    if (!it && !lostVersion(id)) {
      const dir = activePkgDir({ id });
      v.items = (v.items || []).concat([{ v: v.active, dir, at: Math.round(fs.statSync(path.join(dir, 'spec.json')).mtimeMs), by: '', files: 0, specVersion: specVersionOf(dir), note: '', pub: { at: 0, by: '' } }])
        .sort((a: Dict, b: Dict) => Number(String(b.v).slice(1)) - Number(String(a.v).slice(1)));
      writeJson(versionsFile(), books.versions);
    }
  }
  return { lay: taken, thieu: missing };
}

export {
  EDITOR_PKG, pkgDirFor, restorePkg, receivePackage, sameAs, draftRefused, tellDraft, setNote, registerVersion, versionList, pkgDirWith, activePkgDir, lostVersion, packageOf, packageForBuild,
  publishedState, closedVersion, markNever, draftFromVersion, activateVersion, deleteVersion,
  restoreActivePkgs, CHUNK_MAX, UPLOAD_MAX, UPLOAD_MAX_RAW, uploadsDir,
};
