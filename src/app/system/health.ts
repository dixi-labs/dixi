// health.ts — the Health page: «Are the system and the data OK?» (docs/UI review, 14.12.2026).
//
// One answer at the top (all good / N problems), then «Needs attention» with an action on every problem, then the
// state of every report, connection and Telegram schedule, and the server resources folded away unless something
// is wrong. Problems can also be pushed to a Telegram chat: one message per NEW problem, one more when it is
// resolved — never the same problem twice.
//
// Data comes from ledgers other modules already keep: builds.json (every report run), schedule.json,
// connections.json (last test / last use / sign-in state), telegram.json (last send of each schedule) and
// boots.json (restarts, including after an uncaught error). Nothing new is measured here.

import type { Dict, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import children = require('../lib/children.js');
import ledger = require('../lib/ledger.js');
import TZ = require('../lib/tz.js');
import RT = require('../reports/runtimes.js');
import { CSS as FRAME_CSS, TIP_JS } from './dixi-ui.js';
import { readBody, jsonTo, failed } from '../lib/http-util.js';
import { connectionHint } from '../datasources/connection-hint.js';

let ctx: any = null;   // { DATA, isAdmin, cockpit, reports(), state, telegram, connectors, publicUrl }
let book = { alert: { enabled: false, bot: '', chatId: '', topicId: '' }, sent: {} as Dict };
const bookFile = () => path.join(ctx.DATA, 'health.json');
const DAY_MS = 86400000;
const CHAT_RE = /^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/;

function loadBook() {
  const d = ledger.load(bookFile()) || {};
  book = { alert: Object.assign({ enabled: false, bot: '', chatId: '', topicId: '' }, d.alert || {}), sent: d.sent && typeof d.sent === 'object' ? d.sent : {} };
}
/** Without `undo`, the memory keeps what was sent: on a full disk the same alert would otherwise go out every time. */
function saveBook(undo?: () => void) { ledger.save(bookFile(), JSON.stringify(book, null, 1), { undo }); }

/* ── the board ─────────────────────────────────────────────────────────── */
const ageInDays = (period: any, today: string) => (/^\d{4}-\d{2}-\d{2}(T\d{4})?$/.test(String(period || '')) ? Math.max(0, Math.round((Date.parse(today) - Date.parse(String(period).slice(0, 10))) / DAY_MS)) : null);
/** How old the data may get before it counts as late, given the schedule. null = no expectation (manual). */
function maxAgeOf(sch: Dict) {
  if (!sch || !sch.enabled) return null;
  if (sch.daily && sch.daily.enabled) return 2;
  if (sch.weekly && sch.weekly.enabled) return 8;
  if (sch.monthly && sch.monthly.enabled) return 33;
  return null;
}
function scheduleText(sch: Dict) {
  // Same wording as the chips in the report list.
  if (!sch || !sch.enabled) return 'Manual';
  if (sch.daily && sch.daily.enabled) return `Scheduled ${sch.daily.time} · daily`;
  if (sch.weekly && sch.weekly.enabled) return `Scheduled ${sch.weekly.time} · weekly`;
  if (sch.monthly && sch.monthly.enabled) return `Scheduled ${sch.monthly.time} · monthly`;
  if (sch.dates && sch.dates.enabled) return 'Scheduled · specific dates';
  return 'Manual';
}

/** `st` = fs.statfsSync of the data folder. A big disk with room to spare is fine at 86 %, so the space left counts too. */
function storageIssue(st: any, help: string | undefined) {
  const GB = 2 ** 30, total = st.blocks * st.bsize, left = st.bavail * st.bsize, pct = 100 * (total - left) / total;
  const red = pct >= 95 && left < 5 * GB;
  if (!red && !(pct >= 85 && left < 20 * GB)) return null;
  return { key: red ? 'storage:full' : 'storage:high', sev: red ? 'error' : 'warn', kind: 'storage', action: 'none',
    title: red ? 'Storage is full' : 'Storage is almost full',
    detail: `${((total - left) / GB).toFixed(1)} of ${(total / GB).toFixed(1)} GB used. When it is full, uploads, refreshes and settings can no longer be saved.`
      + (help ? ' ' + String(help).replace(/[<>]/g, '').slice(0, 200) : '') };
}

/** Problems another program on this server found (Dixi Managed: the check of the customers' installations). It rewrites
 *  <data>/monitor.json = { at, issues: [{ key, sev, title, detail, at }] } every few minutes; this page shows them and the
 *  alert sends them like its own. When the file stops being renewed, that is a problem of its own. No file = no such program. */
const MONITOR_LATE = 30 * 60000;
function monitorIssues(m: Dict, now: number) {
  if (!m || !Array.isArray(m.issues)) return [];
  const clip = (v: any, n: number | undefined) => String(v == null ? '' : v).slice(0, n);
  const out: Dict[] = m.issues.slice(0, 50).filter((i: Dict) => i && i.key && i.title).map((i: Dict) => ({ key: 'monitor:' + clip(i.key, 120), sev: i.sev === 'error' ? 'error' : 'warn',
    kind: 'monitor', title: clip(i.title, 200), detail: clip(i.detail, 400), at: Number(i.at) || undefined, action: 'none' }));
  if (!(now - Number(m.at) < MONITOR_LATE)) out.push({ key: 'monitor:late', sev: 'error', kind: 'monitor', title: 'The server check has stopped',
    detail: 'Problems on this server are no longer detected.', action: 'none' });
  return out;
}

// Requests that add data stop while there is still a little room, so settings can be saved and reports deleted (that is how
// people make space). Without this the write fails half-way through and the page waits for an answer that never comes.
const ADDS = /^\/_(upload_period|upload_pkg|preview|rebuild|samples\/install|datasets\/(check|commit|row)|dash\/draft)$/;
const KEEP_FREE = 50 * 2 ** 20;
function refuseWhenFull(method: string, pathname: string, st: any) {
  if (method !== 'POST' || !ADDS.test(pathname) || !st || st.bavail * st.bsize >= KEEP_FREE) return '';
  return 'Storage is full. Delete reports or files that are no longer needed, or add storage, then try again.';
}

function board() {
  const c = ctx.cockpit, today = TZ.day(Date.now());
  const runs = (c.buildLog ? c.buildLog() : []) || [];
  const issues: any[] = [];

  // reports
  const reports = ctx.reports().filter((r: Dict) => !r.preview).map((r: Dict) => {
    const s = ctx.state[r.id] || {};
    const mine = runs.filter((x: Dict) => x.id === r.id);
    const last = mine.length ? mine[mine.length - 1] : null;
    const isBuilt = !r.external;
    const sch = isBuilt && c.scheduleOf ? c.scheduleOf(r.id) : null;
    const noData = !!c.dataOf && c.dataOf(r.id) === 'none';          // an app without data: nothing about its age applies
    const period = c.activePeriod && !noData ? c.activePeriod(r.id) : '';
    const real = c.freshOf && !noData ? c.freshOf(r.id) : null;      // days behind, measured from the data itself
    const age = real ? real.behind : ageInDays(period, today), maxAge = maxAgeOf(sch);
    const code = c.codeOf ? c.codeOf(r.id) : r.id.toUpperCase();
    const title = (c.titleOf && c.titleOf(r.id)) || r.title || r.id;
    // Today's scheduled runs (build-queue.js slotsToday). A run that failed and will be tried again by itself is shown, not reported:
    // an alert five minutes before it heals teaches people to ignore alerts.
    const slots = isBuilt && ctx.slots ? ctx.slots(r.id) : [], retry = slots.find((x: Dict) => x.st === 'retry');
    const timesOf = (st: string) => slots.filter((x: Dict) => x.st === st).map((x: Dict) => x.time).join(', ');
    let status = 'ok', why = '';
    if (s.phase === 'dang-dung') status = 'running';
    else if (retry) { status = 'retry'; why = `The ${retry.time} run failed. Next retry at ${TZ.text(retry.next).slice(11, 16)}.`; }
    else if ((last && last.ket !== 'ok') || s.phase === 'loi') { status = 'error'; why = (last && last.loi) || s.error || 'The last run failed.'; }
    else if (maxAge !== null && age !== null && age > maxAge) { status = 'late'; why = `Data is ${age} days old. The schedule allows at most ${maxAge}.`; }
    else if (!isBuilt && !noData) status = 'manual';
    const row: Dict = { id: r.id, code, title, status, why, schedule: scheduleText(sch), canRun: isBuilt, period: period, ageDays: age,
      time: null, lastRun: last ? { at: last.xong || last.batDau, ok: last.ket === 'ok', ms: RT.ms(last), by: last.by, error: last.loi } : null };
    const time = RT.stats(mine, Date.now(), s.phase === 'dang-dung' ? s.startedAt : 0);
    row.time = { median: time.median, slow: time.slow ? RT.slowText(time.slow) : '', rising: time.rising };
    // Told once, and gone with the next run of a normal length: a lasting slowdown does not send a message every day.
    if (time.slow) issues.push({ key: `report:${r.id}:slow`, sev: 'warn', kind: 'report', id: r.id, title: `${code} · ${title} — ${time.slow.running ? 'refresh is taking longer than usual' : 'last refresh was slow'}`, detail: row.time.slow, at: time.slow.at, action: 'activity' });
    if (status === 'error') issues.push({ key: `report:${r.id}:error`, sev: 'error', kind: 'report', id: r.id, title: `${code} · ${title} — last run failed`, detail: why, at: row.lastRun && row.lastRun.at, action: isBuilt ? 'run' : 'open' });
    const lost = isBuilt && c.lostVersion ? c.lostVersion(r.id) : '';
    if (lost) issues.push({ key: `report:${r.id}:package`, sev: 'error', kind: 'report', id: r.id, title: `${code} · ${title} — package not available`, detail: `The files of version ${lost}, which is in use, cannot be found. Readers keep the last numbers; refreshes fail. Publish the report again, or choose another version in History.`, action: 'open' });
    if (status === 'late') issues.push({ key: `report:${r.id}:late`, sev: 'warn', kind: 'report', id: r.id, title: `${code} · ${title} — data is late`, detail: why, action: 'run' });
    const addIssue = (kind: string, day: string, detail: string) => issues.push({ key: `report:${r.id}:${kind}`, sev: 'warn', kind: 'report', id: r.id, title: `${code} · ${title} — ${day}`, detail, action: 'run' });
    // «once:» = something that happened and stays so: told one time, never announced as resolved when the day ends.
    if (timesOf('missed')) addIssue(`once:missed:${today}:${timesOf('missed')}`, `${timesOf('missed')} run missed`, 'Dixi was not running at the scheduled time. The source keeps no history, so no version was created.');
    if (timesOf('failed') && status !== 'error') addIssue(`once:failed:${today}:${timesOf('failed')}`, `no version for ${timesOf('failed')}`, 'All attempts of this run failed. Later runs succeeded.');
    const late = slots.filter((x: Dict) => x.st === 'due' && x.late > 15).map((x: Dict) => x.time).join(', ');
    if (late && status !== 'error') addIssue('waiting', `${late} run not started`, 'The run is due and waiting. Other refreshes may be using the available memory.');
    const bn = !retry && c.listPeriods ? c.listPeriods(r.id).find((p: Dict) => p.date === period) : null;
    if (bn && bn.partial) addIssue('partial', 'data is partial', `The source was not fully loaded at read time. ${bn.text}`);
    // Differences found after a refresh (reportchecks.js). Told once each; the row of the report shows them to its owner too.
    if (ctx.checks) ctx.checks(r.id).slice(0, 5).forEach((i: Dict) => issues.push({ key: `report:${r.id}:check:${i.code}`, sev: 'warn', kind: 'report', id: r.id, title: `${code} · ${title} — ${i.title}`, detail: i.detail, action: 'data' }));
    return row;
  });

  // connections
  const conns = ((ctx.connectors && ctx.connectors.statusList) ? ctx.connectors.statusList() : []).map((k: Dict) => {
    const t = k.lastTest, u = k.lastUse, o = k.oauth || {};
    // Same rule as the Connections page: a report that really refreshed within a day of a failed test is the better evidence.
    const newest = u && u.ok && (!t || t.ok || u.at > t.at - 86400000) ? u : [t, u].filter(Boolean).sort((a, b) => (b.at || 0) - (a.at || 0))[0] || null;
    let status = newest ? (newest.ok ? 'ok' : 'error') : 'unknown', why = newest && !newest.ok ? (connectionHint(k.type, newest.error) || newest.error || 'The last use or test failed.') : '';
    // connectors.js calls these «expired» and «none» (until 20.12.2026 this line waited for «error», so Health said «failed»).
    if (o.status === 'expired') { status = 'signin'; why = o.error || 'Sign-in must be renewed.'; } else if (o.status === 'none') status = 'signin';
    if (status === 'error') issues.push({ key: `conn:${k.id}:error`, sev: 'warn', kind: 'connection', id: k.id, title: `Connection "${k.name || k.id}" failed`, detail: why, at: newest && newest.at, action: 'connections' });
    if (status === 'signin' && (o.status === 'expired' || (k.reports || []).length)) issues.push({ key: `conn:${k.id}:signin`, sev: 'warn', kind: 'connection', id: k.id, title: `Connection "${k.name || k.id}" requires a new sign-in`, detail: why, action: 'connections' });
    return { id: k.id, name: k.name || k.id, type: k.typeName || k.type, status, why, lastAt: newest ? newest.at : 0, usedBy: (k.reports || k.usedBy || []).length };
  });

  // telegram
  const tg = (ctx.telegram && ctx.telegram.status) ? ctx.telegram.status() : { bots: [] as any[], jobs: [] as any[] };
  const jobs = tg.jobs.map((j: Dict) => {
    const st = !j.enabled ? 'off' : !j.last ? 'pending' : j.last.ok ? 'ok' : 'error';
    if (st === 'error') issues.push({ key: `tg:${j.id}:error`, sev: 'warn', kind: 'telegram', id: j.id, title: `Delivery "${j.id}" failed`, detail: j.last.error, at: j.last.at, action: 'telegram' });
    return { id: j.id, report: j.report, code: ctx.cockpit.codeOf ? ctx.cockpit.codeOf(j.report) : j.report, status: st, last: j.last };
  });

  // incidents: restarts after an uncaught error, last 7 days
  const boots = (c.bootLog ? c.bootLog() : []) || [];
  const incidents = boots.filter((b: Dict) => b.ket === 'su-co' && Date.now() - b.at < 7 * DAY_MS).map((b: Dict) => ({ at: b.at, text: b.ghi }));
  incidents.slice(-3).forEach((x: Dict) => issues.push({ key: `incident:${x.at}`, sev: 'warn', kind: 'incident', title: 'The app restarted after an error', detail: x.text, at: x.at, action: 'none' }));
  // Backups (backup.js): last run failed, or none for more than 2 days while switched on.
  if (ctx.backup) {
    const bk = ctx.backup.status();
    if (bk.enabled && bk.last && !bk.last.ok) issues.push({ key: `backup:${bk.last.at}`, sev: 'error', kind: 'backup', title: 'The last backup failed', detail: bk.last.error, at: bk.last.at, action: 'none' });
    else if (bk.enabled && bk.last && bk.last.offsite && !bk.last.offsite.ok) issues.push({ key: `backup:offsite:${bk.last.at}`, sev: 'warn', kind: 'backup', title: 'The off-site backup copy failed', detail: bk.last.offsite.error, at: bk.last.at, action: 'none' });
    else if (bk.enabled && bk.newest && Date.now() - bk.newest.at > 2 * 86400000) issues.push({ key: `backup:old:${bk.newest.file}`, sev: 'warn', kind: 'backup', title: 'No backup for more than 2 days', detail: 'Latest backup: ' + bk.newest.file, at: bk.newest.at, action: 'none' });
  }

  // Storage: the disk (or, on Dixi Managed, the storage of the plan) is filling up.
  try { const x = storageIssue(fs.statfsSync(ctx.DATA), process.env.DIXI_STORAGE_HELP); if (x) issues.push(x); } catch (e) { /* not readable here */ }

  issues.push(...children.issues());        // queries refused for lack of memory
  issues.push(...ledger.issues());          // a ledger that was damaged, or that cannot be written

  let monitor = null;
  try { monitor = JSON.parse(fs.readFileSync(path.join(ctx.DATA, 'monitor.json'), 'utf8')); } catch (e) { monitor = e.code === 'ENOENT' ? null : { issues: [] as any[] }; }
  issues.push(...monitorIssues(monitor, Date.now()));

  if (ctx.assistant) issues.push(...ctx.assistant.issues());    // the AI provider refuses the key, or the month's money is spent
  if (ctx.references) issues.push(...ctx.references.issues());  // metrics that no longer match a closed number
  if (ctx.scopes) issues.push(...ctx.scopes.issues());          // the sync of «Data scopes»
  if (ctx.alerts) issues.push(...ctx.alerts.issues());          // alerts that cannot be calculated or sent

  issues.sort((a, b) => (a.sev === b.sev ? (b.at || 0) - (a.at || 0) : a.sev === 'error' ? -1 : 1));
  // Run history (moved here from Usage): the latest 40 runs of every report, newest first.
  const slow = new Map(), byHour = new Map();
  runs.forEach((x: Dict) => { if (!byHour.has(x.id)) byHour.set(x.id, []); byHour.get(x.id).push(x); });
  byHour.forEach((ds) => { const m = RT.marks(ds); ds.forEach((x: any, i: number) => { if (m[i].slow) slow.set(x, m[i]); }); });
  const history = runs.slice(-40).reverse().map((x: Dict) => ({ at: x.xong || x.batDau, id: x.id, code: c.codeOf ? c.codeOf(x.id) : x.id,
    period: x.ky, ms: RT.ms(x), slow: slow.has(x) ? RT.slowText(slow.get(x)) : '', by: x.by, ok: x.ket === 'ok', result: x.ket, error: x.loi }));
  return { issues, reports, connections: conns, telegram: jobs, incidents, bots: tg.bots, runs: history,
    alert: { enabled: !!book.alert.enabled, bot: book.alert.bot, chatId: book.alert.chatId, topicId: book.alert.topicId } };
}

/* ── alerts ─────────────────────────────────────────────────────────────── */
const tgEsc = (v: string | null) => String(v == null ? '' : v).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' } as Dict<string>)[c]);
function linkHealth() {
  const publicBase = String(process.env.DIXI_PUBLIC_URL || '').trim();
  return publicBase ? publicBase.replace(/\/?$/, '/') + '#health' : '';
}
async function sendTelegram(text: string) {
  const a = book.alert;
  if (!ctx.telegram || !ctx.telegram.sendText) throw new Error('Telegram is not available.');
  return ctx.telegram.sendText(a.bot, a.chatId, a.topicId, text);
}
let checking = false;
/** Compare current problems with what was already sent: send the new ones, then the resolved ones. */
async function checkAlerts() {
  if (checking || !book.alert.enabled || !book.alert.bot || !book.alert.chatId) return;
  checking = true;
  try {
    const b = board(), now = Date.now();
    const current = new Map(b.issues.filter((i) => i.kind !== 'incident' || now - (i.at || 0) < DAY_MS).map((i) => [i.key, i]));
    const fresh = [...current.values()].filter((i) => !book.sent[i.key]);
    const cleared = Object.keys(book.sent).filter((k) => !current.has(k)), recovered = cleared.filter((k) => !/:once:/.test(k));
    const link = linkHealth();
    if (fresh.length) {
      const lines = [`<b>⚠ Dixi — ${fresh.length} ${fresh.length > 1 ? 'problems need' : 'problem needs'} attention</b>`]
        .concat(fresh.slice(0, 10).map((i) => `${i.sev === 'error' ? '✕' : '•'} ${tgEsc(i.title)}${i.detail ? '\n   ' + tgEsc(String(i.detail).slice(0, 160)) : ''}`));
      if (fresh.length > 10) lines.push(`…and ${fresh.length - 10} more`);
      if (link) lines.push(`<a href="${tgEsc(link)}">Open Health</a>`);
      await sendTelegram(lines.join('\n'));
      fresh.forEach((i) => { book.sent[i.key] = { at: now, title: i.title }; });
    }
    if (recovered.length) {
      const lines = [`<b>✓ Dixi — resolved</b>`].concat(recovered.slice(0, 10).map((k) => `• ${tgEsc((book.sent[k] && book.sent[k].title) || k)}`));
      await sendTelegram(lines.join('\n'));
      recovered.forEach((k) => { delete book.sent[k]; });
    }
    cleared.forEach((k) => { delete book.sent[k]; });
    if (fresh.length || cleared.length) saveBook();
  } catch (e) {
    console.log(`[health] alert not sent: ${e.message}`);
  } finally { checking = false; }
}

function init(c: any) {
  ctx = c;
  loadBook();
  // First check a few minutes after start (builds and schedules settle first), then every 5 minutes.
  setTimeout(() => { checkAlerts(); setInterval(checkAlerts, 5 * 60000).unref(); }, 3 * 60000).unref();
}

/* ── HTTP ──────────────────────────────────────────────────────────────── */
function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  if (p !== '/health' && !p.startsWith('/_health/')) return false;
  const json = jsonTo(res);
  if (!ctx.isAdmin(user)) {
    if (p === '/health') { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Only admins can open Health.'); }
    else json(403, { error: 'Only admins can open Health.' });
    return true;
  }
  if (req.method === 'GET' && p === '/health') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(page());
    return true;
  }
  if (req.method === 'GET' && p === '/_health/board') { json(200, board()); return true; }
  if (req.method === 'POST' && p === '/_health/limit') {
    readBody(req, 1000).then((b) => {
      if (!b) return json(400, { error: 'Invalid request.' });
      children.setLimit(Number(String(b.mb || '').trim() || 0));
      const l = children.limits();
      json(200, { ok: true, message: l.chosenMb ? `Saved. Queries and refreshes may use ${l.capMb} MB.` : `Saved. The limit is automatic: ${l.capMb} MB.` });
    }).catch(failed(json));
    return true;
  }
  if (req.method === 'POST' && (p === '/_health/alert' || p === '/_health/alert/test')) {
    readBody(req, 8192).then(async (b) => {
      if (!b) return json(400, { error: 'Invalid request.' });
      if (p === '/_health/alert') {
        const bot = String(b.bot || ''), chatId = String(b.chatId || '').trim(), topicId = String(b.topicId || '').trim();
        const enabled = !!b.enabled;
        if (enabled) {
          const bots = (ctx.telegram && ctx.telegram.status) ? ctx.telegram.status().bots : [];
          if (!bots.some((x: Dict) => x.id === bot)) return json(400, { error: 'Select a Telegram bot. Bots are added on the Channels page.' });
          if (!CHAT_RE.test(chatId)) return json(400, { error: 'Chat ID must be a number such as -1001234567890, or @channelname.' });
          if (topicId && !/^\d{1,12}$/.test(topicId)) return json(400, { error: 'Topic ID must be a number.' });
        }
        const turnedOn = enabled && !book.alert.enabled;
        book.alert = { enabled, bot, chatId, topicId };
        if (turnedOn) book.sent = {};           // turned on: report what is wrong right now, once
        saveBook(loadBook);
        if (enabled) setTimeout(checkAlerts, 2000);
        return json(200, { ok: true, message: enabled ? 'Alerts are on. Current problems will be sent once.' : 'Alerts are off.' });
      }
      try {
        if (!book.alert.bot || !book.alert.chatId) return json(400, { error: 'Save a bot and a chat ID before sending a test.' });
        await sendTelegram('<b>Dixi test alert</b>\nDixi alerts will be sent to this chat.');
        json(200, { ok: true, message: 'Test message sent.' });
      } catch (e) { json(502, { error: e.message }); }
    }).catch(failed(json));
    return true;
  }
  json(404, { error: 'not found' });
  return true;
}

/* ── page (runs INSIDE the cockpit frame, view «health») ───────────────── */
function page() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Health</title>
<script src="_i18n.js"></script>
<script>if (window.top === window) location.replace('./#health');</script>
<style>${FRAME_CSS()}
.tong{display:flex;align-items:center;gap:12px;padding:16px 18px;border-radius:12px;background:var(--ok-soft);color:var(--ok);font-weight:700;font-size:16px;margin-bottom:6px}
.tong.bad{background:var(--err-soft);color:var(--err)}.tong.warn{background:var(--warn-soft);color:var(--warn)}
.tong .dot{width:12px;height:12px;border-radius:50%;background:currentColor}
.iss{display:flex;align-items:flex-start;gap:12px;padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:var(--surface);margin-top:8px}
.iss .ic{font-weight:800;width:18px;text-align:center}.iss.sev-error .ic{color:var(--err)}.iss.sev-warn .ic{color:var(--warn)}
.iss .tx{flex:1;min-width:0}.iss .tx b{display:block}.iss .tx span{display:block;color:var(--muted);font-size:13px;word-break:break-word}
.st{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600}
.st i{width:8px;height:8px;border-radius:50%;background:#9aa3b5}
.st.ok i,.st.done i,.st.working i,.st.sent i{background:var(--ok)}.st.stopped i{background:#9aa3b5}.st.error i,.st.signin i{background:var(--err)}.st.late i,.st.retry i,.st.pending i{background:var(--warn)}.st.running i{background:var(--brand)}
.cham{color:var(--warn)}
details.res summary{cursor:pointer;font-weight:600}
.kv{display:flex;gap:22px;flex-wrap:wrap;margin-top:8px;color:var(--muted);font-size:13px}.kv b{color:var(--text);font-size:15px;display:block}
.al{display:grid;grid-template-columns:auto 1fr;gap:8px 12px;align-items:center;max-width:620px;margin-top:8px}
.al input,.al select{height:34px;border:1px solid var(--line);border-radius:8px;padding:0 10px;background:var(--surface);color:var(--text)}
</style></head><body>
<div id="flash" role="status" aria-live="polite"></div>
<div class="toolbar"><h1>Health</h1><span class="sub">System and data status</span><span class="spacer"></span><button id="reload">Reload</button></div>
<div id="tong" class="tong"><span class="dot"></span><span>Loading…</span></div>

<section id="secIss" hidden><div class="sec-h"><h2>Needs attention</h2></div><div id="iss"></div></section>

<section><div class="sec-h"><h2>Reports</h2></div>
<table class="fit"><thead><tr><th>Report</th><th style="width:22%">Status</th><th style="width:110px">Data as of</th><th class="c2" style="width:110px">Last run</th><th style="width:130px" title="The last run, and the median of the last 30 days">Run time (median)</th><th class="c3" style="width:150px">Schedule</th><th style="width:105px"></th></tr></thead><tbody id="reps"></tbody></table></section>

<section><div class="sec-h"><h2>Connections</h2></div>
<table class="fit"><thead><tr><th>Connection</th><th class="c3" style="width:170px">Type</th><th style="width:36%">Status</th><th class="c2" style="width:150px">Last used or tested</th><th class="c2" style="width:80px">Reports</th></tr></thead><tbody id="cons"></tbody></table></section>

<section><div class="sec-h"><h2>Telegram</h2></div>
<table class="fit"><thead><tr><th>Schedule</th><th style="width:20%">Report</th><th style="width:30%">Status</th><th style="width:120px">Last sent</th></tr></thead><tbody id="tgs"></tbody></table></section>

<section><div class="sec-h"><h2>Alerts</h2></div>
<p class="note">Sends one Telegram message when a problem occurs and one when it is resolved. Bots are added on the Channels page.</p>
<div class="al">
  <label for="aOn">Send alerts</label><span><input type="checkbox" id="aOn" style="height:auto"></span>
  <label for="aBot">Bot</label><select id="aBot"></select>
  <label for="aChat">Chat ID</label><input id="aChat" placeholder="-1001234567890 or @channel">
  <label for="aTopic">Topic ID</label><input id="aTopic" placeholder="Optional, for groups with topics">
  <span></span><span><button class="pri" id="aSave">Save</button> <button id="aTest">Send test</button></span>
</div></section>

<section><details class="res"><summary>Run history</summary>
<table class="fit" style="margin-top:8px"><thead><tr><th style="width:120px">Finished</th><th style="width:16%">Report</th><th class="c2" style="width:150px">Data period</th><th style="width:110px">Duration</th><th class="c3" style="width:16%">Started by</th><th>Result</th></tr></thead><tbody id="runs"></tbody></table></details></section>

<section><details class="res" id="res"><summary>Server resources</summary><div id="resBody" class="kv"></div>
<div class="al" id="lim" hidden>
  <label for="lMb">Memory for queries and refreshes (MB)</label><span><input id="lMb" inputmode="numeric" style="width:120px" aria-describedby="lHint"> <button class="pri" id="lSave">Save</button></span>
  <span></span><span id="lHint" style="color:var(--muted)"></span>
</div></details></section>


<script>
var $ = function (s) { return document.querySelector(s); };
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
var flashT;
function flash(msg, bad){ var f = $('#flash'); f.className = 'on ' + (bad ? 'bad' : 'ok'); f.textContent = msg; clearTimeout(flashT); flashT = setTimeout(function(){ f.className = ''; }, bad ? 7000 : 3500); }
function ago(ms){ if (!ms) return '—'; var s = Math.round((Date.now() - ms) / 1000); if (s < 60) return s + ' s ago'; var m = Math.round(s / 60); if (m < 60) return m + ' min ago'; var h = Math.round(m / 60); if (h < 24) return h + ' h ago'; var d = Math.round(h / 24); return d === 1 ? 'yesterday' : d + ' days ago'; }
function post(p, b){ return fetch(p, {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(b || {})}).then(function(r){ return r.json().then(function(j){ if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); }); }
// Same words as the report list (Ready · Refreshing · Error), same date format (dd/mm/yyyy) — UI review 14.12.2026.
var LABELS = { ok:'Ready', running:'Refreshing', error:'Error', late:'Late', retry:'Retrying', manual:'Manual', signin:'Sign-in required', unknown:'Not used', off:'Off', pending:'Not sent', done:'Done', stopped:'Stopped', working:'Working', sent:'Sent' };
function fmtD(d){ return /^\\d{4}-\\d{2}-\\d{2}(T\\d{4})?$/.test(String(d || '')) ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) + (d.length > 10 ? ' ' + d.slice(11, 13) + ':' + d.slice(13) : '') : (d || '—'); }
// Times in tables read like the rest of the cockpit: «09:30» today, «14/12 09:30» otherwise (the installation's time zone).
${TZ.CLIENT}
function timeText(ms){ if (!ms) return '—'; var x = new Date(Number(ms) + dixiOff(ms)).toISOString(), h = new Date(Date.now() + dixiOff(Date.now())).toISOString().slice(0, 10);
  return x.slice(0, 10) === h ? x.slice(11, 16) : x.slice(8, 10) + '/' + x.slice(5, 7) + ' ' + x.slice(11, 16); }
function ageText(n){ return n === null || n === undefined ? '' : n === 0 ? 'Today' : n === 1 ? 'Yesterday' : n + ' days'; }
function st(s){ return '<span class="st ' + s + '"><i></i>' + (LABELS[s] || s) + '</span>'; }
function openTop(hash){ try { window.top.location.hash = hash; window.top.location.reload(); } catch (e) { location.href = './' + hash; } }
${TIP_JS}
${RT.CLIENT}
function render(d){
  var n = d.issues.length, err = d.issues.filter(function(i){ return i.sev === 'error'; }).length;
  $('#tong').className = 'tong' + (err ? ' bad' : n ? ' warn' : '');
  $('#tong').innerHTML = '<span class="dot"></span><span>' + (n ? n + (n === 1 ? ' problem needs' : ' problems need') + ' attention' : 'No problems detected') + '</span>';
  $('#secIss').hidden = !n;
  $('#iss').innerHTML = d.issues.map(function(i){
    var act = i.action === 'run' ? '<button class="pri" data-run="' + esc(i.id) + '">Run again</button>'
      : i.action === 'connections' ? '<button data-top="#connections">Open Connections</button>'
      : i.action === 'data' ? '<button data-top="#data=' + esc(i.id) + '">Open data</button>'
      : i.action === 'activity' ? '<button data-top="#activity=' + esc(i.id) + '">Open activity</button>'
      : i.action === 'catalog' ? '<button data-top="#catalog">Open Catalog</button>'
      : i.action === 'telegram' ? '<button data-top="#telegram">Open Channels</button>' : '';
    return '<div class="iss sev-' + i.sev + '"><span class="ic">' + (i.sev === 'error' ? '✕' : '!') + '</span><div class="tx"><b>' + esc(i.title) + '</b>'
      + (i.detail ? '<span>' + esc(i.detail) + '</span>' : '') + (i.at ? '<span>' + ago(i.at) + '</span>' : '') + '</div>' + act + '</div>';
  }).join('');
  $('#reps').innerHTML = d.reports.map(function(r){
    var lr = r.lastRun;
    return '<tr><td class="nm"><b>' + esc(r.title) + '</b><div class="hint">' + esc(r.code) + '</div></td><td>' + st(r.status) + (r.why ? '<div class="hint">' + esc(r.why) + '</div>' : '') + '</td>'
      + '<td>' + (r.period ? esc(ageText(r.ageDays)) + '<div class="hint">' + esc(fmtD(r.period)) + '</div>' : '—') + '</td>'
      + '<td class="c2">' + (lr ? timeText(lr.at) + '<div class="hint">' + esc(lr.by || '') + '</div>' : '—') + '</td>'
      + '<td' + (lr ? '' : ' class="c2"') + '>' + (lr ? dixiDur(lr.ms) + (r.time.slow ? ' <span class="cham" title="' + esc(r.time.slow) + '">⚠</span>' : '')
        + (r.time.median === null ? '' : '<div class="hint"' + (r.time.rising ? ' title="Median of the last 5 runs: ' + dixiDur(r.time.rising.to) + '. Before: ' + dixiDur(r.time.rising.from) + '."' : '') + '><span>median ' + dixiDur(r.time.median) + '</span>' + (r.time.rising ? ' <span class="cham">▲</span>' : '') + '</div>') : '—') + '</td><td class="c3">' + esc(r.schedule) + '</td>'
      + '<td class="act">' + (r.canRun && r.status !== 'running' ? '<button data-run="' + esc(r.id) + '">Run now</button>' : '') + '</td></tr>';
  }).join('') || '<tr><td colspan="7" class="note">No reports.</td></tr>';
  $('#cons').innerHTML = d.connections.map(function(k){
    return '<tr><td class="nm"><b>' + esc(k.name) + '</b></td><td class="c3">' + esc(k.type) + '</td><td>' + st(k.status === 'ok' ? 'working' : k.status) + (k.why ? '<div class="hint">' + esc(k.why) + '</div>' : '') + '</td><td class="c2">' + timeText(k.lastAt) + '</td><td class="c2">' + k.usedBy + '</td></tr>';
  }).join('') || '<tr><td colspan="5" class="note">No connections.</td></tr>';
  $('#tgs').innerHTML = d.telegram.map(function(j){
    return '<tr><td class="nm"><b>' + esc(j.id) + '</b></td><td>' + esc(j.code) + '</td><td>' + st(j.status === 'ok' ? 'sent' : j.status) + (j.last && !j.last.ok && j.last.error ? '<div class="hint">' + esc(j.last.error) + '</div>' : '') + '</td><td>' + timeText(j.last && j.last.at) + '</td></tr>';
  }).join('') || '<tr><td colspan="4" class="note">No Telegram schedules.</td></tr>';
  $('#runs').innerHTML = (d.runs || []).map(function(x){
    return '<tr><td>' + timeText(x.at) + '</td><td>' + esc(x.code) + '</td><td class="c2">' + esc(fmtD(x.period)) + '</td><td>' + dixiDur(x.ms) + (x.slow ? ' <span class="cham" title="' + esc(x.slow) + '">⚠</span>' : '') + '</td><td class="c3">' + esc(x.by || '—') + '</td>'
      + '<td>' + st(x.ok ? 'done' : x.result === 'dung' ? 'stopped' : 'error') + (x.error ? '<div class="hint">' + esc(x.error) + '</div>' : '') + '</td></tr>';
  }).join('') || '<tr><td colspan="6" class="note">No runs recorded.</td></tr>';
  var a = d.alert;
  $('#aBot').innerHTML = '<option value="">Select a bot</option>' + d.bots.map(function(b){ return '<option value="' + esc(b.id) + '"' + (b.id === a.bot ? ' selected' : '') + '>' + esc(b.name || b.id) + '</option>'; }).join('');
  if (!$('#aChat').matches(':focus')) $('#aChat').value = a.chatId || '';
  if (!$('#aTopic').matches(':focus')) $('#aTopic').value = a.topicId || '';
  $('#aOn').checked = !!a.enabled;
}
function load(){
  fetch('_health/board').then(function(r){ return r.json(); }).then(render).catch(function(e){ flash('Could not load: ' + e.message, true); });
  fetch('_health').then(function(r){ return r.json(); }).then(function(h){
    var ram = h.ram || {}, cpu = ram.cpu || {}, b = h.build || {};
    var alarms = (ram.chamTran || 0) + (ram.biGiet || 0) + (cpu.soLanBiBop || 0);
    $('#resBody').innerHTML = '<div><b>' + (ram.dungMb || 0) + ' / ' + (ram.tranMb || '—') + ' MB</b>Memory in use</div>'
      + '<div><b>' + (b.so || 0) + ' / ' + (b.tranSo || 0) + '</b>Refreshes running</div>'
      + (h.work ? '<div title="' + h.work.running + ' queries running, ' + h.work.waiting + ' waiting"><b>' + h.work.usedMb + ' / ' + h.work.capMb + ' MB</b>Reserved for queries and refreshes</div>' : '')
      + '<div><b>' + (h.uptimePhut || 0) + ' min</b>Time since restart</div>'
      + '<div><b>' + (alarms ? alarms : 'None') + '</b>Memory limit hits / kills / CPU throttling</div>';
    if (alarms) $('#res').open = true;
    var w = h.work; $('#lim').hidden = !w; if (!w) return;
    var box = $('#lMb'); box.disabled = $('#lSave').disabled = w.fixed; box.placeholder = 'Automatic: ' + w.mostMb;
    if (!box.matches(':focus')) box.value = w.fixed ? w.capMb : w.chosenMb || '';
    $('#lHint').textContent = w.fixed ? 'Set on the server (DIXI_WORK_MEM_MB).'
      : 'Leave empty for automatic. From ' + w.minMb + ' to ' + w.mostMb + '. About ' + w.atOnce + ' queries can run at the same time; the others wait for their turn.';
  }).catch(function(){});
}
document.addEventListener('click', function(e){
  var t = e.target.closest('button'); if (!t) return;
  if (t.id === 'reload') return load();
  if (t.dataset.top) return openTop(t.dataset.top);
  if (t.dataset.run) {
    t.disabled = true;
    post('_rebuild?id=' + encodeURIComponent(t.dataset.run), {}).then(function(j){ flash(j.message || 'Queued.'); setTimeout(load, 1500); })
      .catch(function(er){ flash(er.message, true); t.disabled = false; });
    return;
  }
  if (t.id === 'lSave') post('_health/limit', { mb: $('#lMb').value }).then(function(j){ flash(j.message); $('#lMb').blur(); load(); }).catch(function(er){ flash(er.message, true); });
  if (t.id === 'aSave') {
    post('_health/alert', { enabled: $('#aOn').checked, bot: $('#aBot').value, chatId: $('#aChat').value, topicId: $('#aTopic').value })
      .then(function(j){ flash(j.message); load(); }).catch(function(er){ flash(er.message, true); });
  }
  if (t.id === 'aTest') post('_health/alert/test', {}).then(function(j){ flash(j.message); }).catch(function(er){ flash(er.message, true); });
});
load(); setInterval(load, 60000);
</script></body></html>`;
}

export { init, api, board, storageIssue, refuseWhenFull, monitorIssues };
