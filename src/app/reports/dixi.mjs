#!/usr/bin/env node
// dixi.mjs — send reports kept in git to Dixi, from a command line or from CI. One file, Node 18 or later, nothing to install.
// Download it from Dixi (Account → AI access → Reports in git) and commit it beside your reports. Guide: help/git in your Dixi.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const HELP = `Send reports kept in git to Dixi. A push makes a draft; a person publishes it in Dixi.

  node dixi.mjs push <folder>              one report (a folder with spec.json), or a folder of such folders
  node dixi.mjs pull <report> [folder]     write the published files of a report to [folder]/<report>
  node dixi.mjs status [report]            published version, waiting draft, approval

  push   --dry-run      run the checks of a push, store nothing
         --wait         wait until the preview is built (also one that is still being built); fails when it fails
         --replace      take the place of a draft somebody else sent
         --note "why"   the reason reviewers read (default: the commit message)
  pull   --force        overwrite local files that are not committed

The name of a report's folder is the report's code, as in its link.

Environment:
  DIXI_URL     address of Dixi, for example https://dixi.example.com
  DIXI_TOKEN   personal token with the scope "Read and propose changes" (Dixi → Account → AI access)

Exit code: 0 done or nothing to do · 1 a report was refused · 2 wrong use · 3 Dixi did not answer or refused the token`;

class Stop extends Error { constructor(message, code = 1) { super(message); this.code = code; } }
const TOKEN = String(process.env.DIXI_TOKEN || '').trim(), CODE = /^[a-z0-9][a-z0-9-]{0,38}$/;
const SENT = /^(spec\.json|queries\/[A-Za-z0-9._-]+\.sql|builder\/[A-Za-z0-9._-]+\.html)$/, MAX = 5.8 * 1048576;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Text from the server, from git or from the name of a folder, as one plain line: no escape codes for the terminal, no token. */
const flat = (s) => { const t = String(s ?? ''); return (TOKEN ? t.split(TOKEN).join('***') : t).replace(/[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim(); };
/** Everything but --help is printed here. CI systems obey lines that start with «::», and «##[» or «##vso[» anywhere: no line can hold one. */
const print = (text, to = console.log) => { const t = flat(text).replace(/##(?=\[|vso\[)/gi, '# #'); to(/^[\p{L}\p{N}"“]/u.test(t) ? t : `dixi: ${t}`); };
const say = (name, text) => print(`${flat(name)}: ${text}`);
const slashes = (p) => p.split(path.sep).join('/');
const shown = (p) => slashes(path.relative(process.cwd(), p)) || '.';

// ── Dixi ────────────────────────────────────────────────────────────────────────────────────────
function address() {
  if (!process.env.DIXI_URL) throw new Stop('DIXI_URL is not set: the address of your Dixi, for example https://dixi.example.com', 2);
  if (!TOKEN) throw new Stop('DIXI_TOKEN is not set. Create a token in Dixi → Account → AI access, with the scope "Read and propose changes".', 2);
  if (/[^\x21-\x7e]/.test(TOKEN)) throw new Stop('DIXI_TOKEN is not a token: it holds a space or a line break.', 2);
  let u; try { u = new URL(process.env.DIXI_URL.trim()); } catch { throw new Stop('DIXI_URL is not an address. It looks like https://dixi.example.com', 2); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) || process.env.DIXI_ALLOW_HTTP === '1'))) {
    throw new Stop('DIXI_URL must start with https://, otherwise the token can be read on the way. To accept that inside your own network, set DIXI_ALLOW_HTTP=1.', 2);
  }
  return /\/mcp\/?$/.test(u.pathname) ? u.origin + u.pathname.replace(/\/$/, '') : `${u.origin}/mcp`;
}
/** One question to Dixi. Asking twice is safe: the same files a second time are «no change». */
async function ask(name, args) {
  const url = address(), body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  if (Buffer.byteLength(body) > MAX) throw new Stop('The report is larger than 5.8 MB, the most that can be sent this way.');
  for (let turn = 1; ; turn++) {
    let res, text;
    try {
      res = await fetch(url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(90000), body,
        headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${TOKEN}`, 'user-agent': 'dixi-command' } });
      text = await res.text();
    } catch (e) {
      if (turn < 3) { await sleep(turn * 1500); continue; }
      throw new Stop(`${url} cannot be reached: ${(e.cause && (e.cause.message || e.cause.code)) || e.message}`, 3);
    }
    if ([502, 503, 504].includes(res.status) && turn < 3) { await sleep(turn * 1500); continue; }
    if (res.status === 429 && turn < 5) { await sleep(15000); continue; }
    if (res.status === 401) throw new Stop('Dixi refused the token: it is wrong, expired or revoked. Create a new one in Dixi → Account → AI access and set DIXI_TOKEN.', 3);
    if (res.status >= 300 && res.status < 400) throw new Stop(`${url} leads to another address, probably a sign-in page. Set DIXI_URL to the address of Dixi itself; its proxy must let /mcp through.`, 3);
    if (res.status === 413) throw new Stop('The report is larger than the proxy in front of Dixi lets through. Its administrator can raise the limit for /mcp to 6 MB.');
    let j; try { j = JSON.parse(text); } catch { throw new Stop(`${url} did not answer like Dixi (HTTP ${res.status}). Check DIXI_URL.`, 3); }
    if (j.error || !j.result) throw new Stop(`Dixi: ${typeof j.error === 'string' ? j.error : (j.error && j.error.message) || `HTTP ${res.status}`}${/Unknown tool/.test(text) ? ' (this Dixi is older than this command: download dixi.mjs again after the upgrade)' : ''}`, 3);
    if (j.result.isError) throw new Stop(j.result.content.map((c) => c.text).join(' '));
    return j.result.structuredContent;
  }
}

// ── the files of a report ───────────────────────────────────────────────────────────────────────
function isFolder(dir) {
  const s = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (s && s.isSymbolicLink()) throw new Stop(`${shown(dir)}: links are not followed.`);
  return !!s && s.isDirectory();
}
/** The files of one folder that make up the report: [{ path, content }]. Anything unexpected in queries/ or builder/ is an error, not left out. */
function readReport(dir) {
  const files = [], left = [];
  const take = (rel) => {
    const f = path.join(dir, rel), s = fs.lstatSync(f);
    if (s.isSymbolicLink()) throw new Stop(`${shown(f)}: links are not followed. Put the file itself here.`);
    if (!s.isFile() || !SENT.test(rel)) throw new Stop(`${shown(f)}: not accepted. A report is spec.json, queries/*.sql and builder/*.html; names use letters, digits, dot, _ and -.`);
    let content; try { content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(f)); } catch { throw new Stop(`${shown(f)}: not a UTF-8 text file.`); }
    files.push({ path: rel, content: content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') });        // the same text from every computer
  };
  for (const n of fs.readdirSync(dir).sort()) {
    if (n === 'spec.json') take(n);
    else if (['queries', 'builder', 'vendor'].includes(n) && isFolder(path.join(dir, n))) { for (const x of fs.readdirSync(path.join(dir, n)).sort()) if (!x.startsWith('.')) take(`${n}/${x}`); }
    else if (!n.startsWith('.') && !/\.md$/i.test(n)) left.push(n);
  }
  return { files, left };
}
/** The report folders below `where`: itself, or its direct subfolders. links = folders that are links: refused, never skipped in silence. */
function reportsIn(where) {
  const root = path.resolve(where);
  if (!isFolder(root)) throw new Stop(`${where}: no such folder.`, 2);
  const has = (d) => !!fs.lstatSync(path.join(d, 'spec.json'), { throwIfNoEntry: false });
  if (has(root)) return { dirs: [root], links: [] };
  const names = fs.readdirSync(root).filter((n) => !n.startsWith('.') && n !== 'node_modules').sort().map((n) => path.join(root, n)), all = names.filter((d) => fs.lstatSync(d).isDirectory()), dirs = all.filter(has);
  const links = names.filter((d) => fs.lstatSync(d).isSymbolicLink() && !(fs.statSync(d, { throwIfNoEntry: false }) || { isFile: () => false }).isFile());
  if (!dirs.length && !links.length) throw new Stop(`${where}: no report here. A report is a folder with a spec.json.`, 2);
  all.filter((d) => !has(d)).forEach((d) => say(shown(d), 'left out, it has no spec.json.'));
  return { dirs, links };
}

// ── git ─────────────────────────────────────────────────────────────────────────────────────────
const OWN = ['--', 'spec.json', 'queries', 'builder'];
function git(dir, ...args) { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1e7 }); }
/** Files of the report that differ from the last commit, are not in git, or are ignored by it. */
const uncommitted = (dir) => git(dir, 'status', '--porcelain', '--ignored', ...OWN).trim() !== '';
/** The last commit that touched this report, on which branch, and where to read it. */
function sourceOf(dir) {
  const E = process.env, first = (...xs) => { for (const f of xs) { try { const v = f(); if (v) return String(v).trim(); } catch { /* the next one */ } } return ''; };
  let commit = '', message = '', changed = false, why = '';
  try { [commit, message] = git(dir, 'log', '-1', '--format=%H%x00%B', ...OWN).split('\0'); if (commit) changed = uncommitted(dir); }
  catch (e) {
    why = flat(String(e.stderr || e.message).trim().split('\n')[0]);
    commit = E.GITHUB_SHA || E.CI_COMMIT_SHA || ''; message = E.CI_COMMIT_MESSAGE || '';                  // a CI image without git
  }
  if (!commit) return { source: null, why };
  const branch = first(() => E.GITHUB_HEAD_REF, () => E.GITHUB_REF_NAME, () => E.CI_COMMIT_REF_NAME, () => git(dir, 'symbolic-ref', '--short', 'HEAD'));
  const base = first(() => E.GITHUB_ACTIONS && `${E.GITHUB_SERVER_URL}/${E.GITHUB_REPOSITORY}/commit/`, () => E.GITLAB_CI && `${E.CI_PROJECT_URL}/-/commit/`, () => {
    const u = new URL(git(dir, 'remote', 'get-url', 'origin').trim());                                     // no user name or password of the remote
    return u.protocol === 'https:' && `https://${u.host}${u.pathname.replace(/\/$/, '').replace(/\.git$/, '')}/${/gitlab/.test(u.host) ? '-/commit' : /bitbucket/.test(u.host) ? 'commits' : 'commit'}/`;
  });
  return { source: { commit, branch, message: String(message || '').replace(/^[\w-]+-by:.*$/gim, '').trim().slice(0, 2000), url: base.startsWith('https://') ? base + commit : '', changed }, why };
}

// ── push ────────────────────────────────────────────────────────────────────────────────────────
/** A refusal, with the file it is about when it names one. */
function about(dir, files, message) {
  let f = files.map((x) => x.path).sort((a, b) => b.length - a.length).find((p) => message.includes(p)) || '';
  const q = /^Query "([^"]+)"/i.exec(message);                                                               // it names the query: say in which file that is
  if (!f && q) { try { f = String(JSON.parse(files.find((x) => x.path === 'spec.json').content).queries.find((x) => x.label === q[1]).file || ''); } catch { /* spec.json, below */ } }
  if (!f && (q || /\bconnection\b/i.test(message))) f = 'spec.json';
  return `${f ? `${shown(path.join(dir, f))}: ` : ''}${f && message.startsWith(`${f}: `) ? message.slice(f.length + 2) : message}`;
}
async function waitFor(id, version) {
  for (const end = Date.now() + 45 * 60000; Date.now() < end; await sleep(3000)) {
    const d = (await ask('git_status', { report: id })).reports[0].draft;
    if (!d || d.version !== version) throw new Stop(`Draft ${version} is gone: it was published, discarded or replaced while this command waited.`);
    if (d.state === 'failed') throw new Stop(`the preview failed: ${d.error}`);
    if (d.state === 'ready') return say(id, `the preview is ready. ${draftText(d)}`);
  }
  throw new Stop('The preview is still being built after 45 minutes.');
}
const waits = (w) => (w ? `Draft ${w.version} by ${w.by} waits` : '');
async function pushOne(dir, o) {
  const id = path.basename(dir).toLowerCase();
  if (!CODE.test(id)) throw new Stop(`${shown(dir)}: the folder name is the code of the report: lowercase letters, digits and hyphens, at most 39.`);
  const { files, left } = readReport(dir), { source, why } = sourceOf(dir), spec = files.find((f) => f.path === 'spec.json');
  let title; try { title = JSON.parse(spec.content).title; } catch (e) { throw new Stop(`${shown(path.join(dir, 'spec.json'))}: not valid JSON (${e.message}).`); }
  if (!source && !o.note) throw new Stop(`${shown(dir)}: no commit holds this report yet${why ? ` (${why})` : ''}. Commit it, or add --note "why the report changes".`);
  if (left.length) say(id, `not sent: ${left.join(', ')}`);
  let r;
  for (const end = Date.now() + 20 * 60000; !r;) {
    try { r = await ask('git_push', { report: id, title, files, source: source || undefined, note: o.note, dry_run: !!o['dry-run'], replace: !!o.replace }); }
    catch (e) {
      if (o.wait && /still building/.test(e.message) && Date.now() < end) { await sleep(4000); continue; }          // the draft before this one
      if (e.code === 1) e.message = about(dir, files, e.message);
      throw e;
    }
  }
  const from = source ? ` from commit ${source.commit.slice(0, 7)}${source.changed ? ' and changes that are not committed' : ''}` : '';
  if (r.not_from_git) say(id, `published version ${r.not_from_git} did not come from git. If you have not pulled it, this draft undoes its changes: node dixi.mjs pull ${id}`);
  (r.look_at || []).forEach((x) => say(id, `check: ${x}`));
  if (r.row_rules) say(id, `WARNING, row-level security: ${r.row_rules} Unless that is intended, correct "rls" in ${shown(path.join(dir, 'spec.json'))}.`);
  (r.set_in_dixi || []).forEach((x) => say(id, x));
  if (r.state === 'no_change') {
    const pv = r.preview || {};                                              // of the waiting draft; only a dry run gets here with a failed one
    if (pv.state === 'failed') throw new Stop(`these files are draft ${r.version}, and its preview failed: ${pv.error} — correct them, or push without --dry-run to build it again.`);
    say(id, `no change. Dixi has the same files as ${r.same_as === 'draft' ? `draft ${r.version}, ${pv.state === 'ready' ? 'which waits for review' : 'whose preview is being built'}` : `published version ${r.version}`}.${r.waiting ? ` ${waits(r.waiting)} with other files: discard it in Dixi if it is no longer wanted.` : ''}`);
    if (o.wait && r.same_as === 'draft') await waitFor(id, r.version);
  } else if (r.state === 'valid') say(id, `the checks passed; nothing was stored. A push makes a draft${r.new_report ? ' of a new report' : ''}${from}.${r.waiting ? ` ${waits(r.waiting)}${r.waiting.someone_else ? ': a push would need --replace' : ' and would be replaced'}.` : ''}`);
  else {
    say(id, `draft ${r.version}${r.new_report ? ' of a new report' : ''} made${from}. ${r.failed_before ? `The preview of draft ${r.failed_before} with the same files failed; it is built again. ` : ''}${r.replaced ? `It takes the place of draft ${r.replaced.version} by ${r.replaced.by}. ` : ''}Readers see no change until it is published in Dixi.`);
    if (o.wait) await waitFor(id, r.version);
  }
}
async function push(where, o) {
  if (!where) throw new Stop('Which folder? node dixi.mjs push <folder>', 2);
  const { dirs, links } = reportsIn(where); let failed = links.length;
  address();
  for (const d of links) print(`${path.basename(d)}: refused. ${shown(d)} is a link, and links are not followed. Put the folder itself here.`, console.error);
  for (const d of dirs) {
    try { await pushOne(d, o); } catch (e) { if (!(e instanceof Stop) || e.code !== 1) throw e; failed++; print(`${path.basename(d)}: refused. ${e.message}`, console.error); }
  }
  if (dirs.length + links.length > 1) print(`${dirs.length + links.length} reports, ${failed} refused.`);
  return failed ? 1 : 0;
}

// ── pull ────────────────────────────────────────────────────────────────────────────────────────
/** An answer that is not a whole report must not touch the disk: files that are not in it would be removed. */
function checkAnswer(r) {
  const no = (why) => { throw new Stop(`${why} Nothing was changed on this computer.`); }, files = (r && r.files) || [], names = new Map();
  if (!Array.isArray(files) || !files.every((f) => f && typeof f.path === 'string' && typeof f.content === 'string')) no('The answer of Dixi is not complete.');
  if (!files.every((f) => SENT.test(f.path))) no('Dixi sent a file name that is not part of a report.');
  const spec = files.find((f) => f.path === 'spec.json'); if (!spec) no('The answer of Dixi is not complete: spec.json is missing.');
  try { JSON.parse(spec.content.replace(/^\uFEFF/, '')); } catch { no('The answer of Dixi is not complete: spec.json cannot be read.'); }
  for (const f of files) {
    const k = f.path.toLowerCase(); if (names.has(k)) no(`${names.get(k)} and ${f.path} have the same name except for upper and lower case, and many computers keep only one of them. Rename one in Dixi.`);
    names.set(k, f.path);
  }
}
async function pull(report, into, o) {
  const id = String(report || '').toLowerCase();
  if (!CODE.test(id)) throw new Stop('Which report? node dixi.mjs pull <report> [folder]. The code is in the link of the report.', 2);
  const dir = path.resolve(into || '.', id), r = await ask('git_pull', { report: id });
  checkAnswer(r);
  const have = isFolder(dir) ? ['spec.json', ...['queries', 'builder'].flatMap((d) => (isFolder(path.join(dir, d)) ? fs.readdirSync(path.join(dir, d)).map((n) => `${d}/${n}`) : []))].filter((f) => SENT.test(f) && fs.lstatSync(path.join(dir, f), { throwIfNoEntry: false })) : [];
  for (const f of have) if (!fs.lstatSync(path.join(dir, f)).isFile()) throw new Stop(`${shown(path.join(dir, f))}: links are not followed.`);
  const text = (s) => s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  // On most computers Main.sql and main.sql are one file. Such a name is changed in place; it is never «gone», or the file just written would be removed.
  const here = (p) => have.find((x) => x === p) || have.find((x) => x.toLowerCase() === p.toLowerCase());
  const write = r.files.filter((f) => !here(f.path) || text(fs.readFileSync(path.join(dir, here(f.path)), 'utf8')) !== text(f.content)), gone = have.filter((f) => !r.files.some((x) => x.path.toLowerCase() === f.toLowerCase()));
  const renamed = r.files.map((f) => [here(f.path), f.path]).filter(([a, b]) => a && a !== b);
  if (gone.length || renamed.length || write.some((f) => here(f.path))) {
    let lost = true; try { lost = uncommitted(dir); } catch { /* not in git: nothing brings them back */ }
    if (lost && !o.force) throw new Stop(`${shown(dir)} has changes that are not committed. Commit them, or add --force to overwrite them.`);
  }
  for (const f of gone) fs.unlinkSync(path.join(dir, f));
  for (const [a, b] of renamed) { fs.renameSync(path.join(dir, a), path.join(dir, b)); say(id, `${a} is now ${b}. If git does not see it: git mv --force ${a} ${b}`); }
  for (const f of write) { const t = path.join(dir, f.path); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.writeFileSync(t, text(f.content)); }
  say(id, `${write.length || gone.length || renamed.length ? `${r.draft ? 'draft' : 'version'} ${r.version} written to ${shown(dir)}: ${write.length} files written, ${gone.length} removed.` : `${shown(dir)} already holds ${r.draft ? 'draft' : 'version'} ${r.version}.`}${r.draft ? ' This report was never published.' : ''}${r.waiting ? ` ${waits(r.waiting)}; it is not in these files.` : ''}`);
  return 0;
}

// ── status ──────────────────────────────────────────────────────────────────────────────────────
const day = (ms) => (ms ? ` on ${new Date(ms).toISOString().slice(0, 10)}` : ''), commitOf = (s) => (s && s.commit ? `, commit ${s.commit.slice(0, 7)}${s.branch ? ` on ${s.branch}` : ''}` : '');
function draftText(d) {
  const a = d.approval; if (d.problem) return d.problem;
  return a ? `${d.changes} ${d.changes === 1 ? 'change' : 'changes'}, ${d.can_alter_numbers} can alter numbers. ${a.state === 'changes requested' ? `${a.by} requested changes: ${a.reason}` : a.state === 'approved' ? `Approved by ${a.by}; publish it in Dixi.` : a.state === 'needs a second person' ? 'A second person must approve it in Dixi.' : 'Review and publish it in Dixi.'}` : '';
}
async function status(report) {
  const { reports } = await ask('git_status', report ? { report: String(report).toLowerCase() } : {});
  if (!reports.length) print('No report you can edit.');
  for (const r of reports) {
    say(r.report, r.uploaded ? 'an uploaded file; it cannot be kept in git.' : r.published ? `published ${r.published.version === 'src' ? 'package that came with Dixi' : `version ${r.published.version}`}${commitOf(r.published.source)}` : 'not published yet');
    if (r.draft) say(r.report, `draft ${r.draft.version} by ${r.draft.by}${day(r.draft.at)}${commitOf(r.draft.source)}: ${r.draft.state === 'ready' ? `preview ready. ${draftText(r.draft)}` : r.draft.state === 'failed' ? `the preview failed. ${r.draft.error || ''}` : 'the preview is being built'}`);
  }
  return 0;
}

// ── the command line ────────────────────────────────────────────────────────────────────────────
const OPTIONS = { push: ['dry-run', 'wait', 'replace', 'note'], pull: ['force'], status: [] }, PLACES = { push: 1, pull: 2, status: 1 };
async function main(argv) {
  if (argv.some((a) => /dix[ir]_[\w-]{20,}/.test(a))) throw new Stop('Do not write a token in a command: others can read it in the history and in logs. Set DIXI_TOKEN. If the token was real, revoke it in Dixi.', 2);
  const [cmd, ...rest] = argv, o = {}, places = [];
  if (!cmd || cmd === 'help' || argv.includes('--help') || argv.includes('-h')) { console.log(HELP); return cmd ? 0 : 2; }
  if (!Object.hasOwn(OPTIONS, cmd)) throw new Stop('Unknown command. Use push, pull or status; --help explains them.', 2);
  for (let i = 0; i < rest.length; i++) {
    const m = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(rest[i]);
    if (!m) { if (rest[i].startsWith('-')) throw new Stop('Unknown option. --help lists them.', 2); places.push(rest[i]); continue; }
    if (!OPTIONS[cmd].includes(m[1]) || (m[1] !== 'note' && m[2] !== undefined)) throw new Stop(`--${m[1]} is not an option of ${cmd}. --help lists them.`, 2);
    o[m[1]] = m[1] === 'note' ? m[2] ?? rest[++i] : true;
    if (m[1] === 'note' && !String(o.note || '').trim()) throw new Stop('--note needs a text.', 2);
  }
  if (places.length > PLACES[cmd]) throw new Stop(`Too many names after ${cmd}. Put a name with spaces in quotes.`, 2);
  return cmd === 'push' ? push(places[0], o) : cmd === 'pull' ? pull(places[0], places[1], o) : status(places[0]);
}
main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { print(e instanceof Stop ? e.message : `Unexpected error: ${e.stack || e.message}`, console.error); process.exitCode = e instanceof Stop ? e.code : 1; });
