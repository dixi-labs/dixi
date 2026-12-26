// telegram.ts — SEND REPORTS TO TELEGRAM on a schedule. Added 12.12.2026 («add a feature to send
// reports to Telegram, with settings for token, chat id, topic, and automatically export the report file
// and send it at set times»).
//
// Two ledgers in one file `<DATA>/telegram.json` (mode 600):
//   bots   Telegram bots: name + token (encrypted with AES-256-GCM using DIXI_SECRET_KEY, like connectors.js)
//   hooks  Slack and Microsoft Teams webhooks (webhooks.js): name + address, encrypted the same way
//   jobs   schedules: which report · which bot · chat id · topic (message_thread_id) · time · which days
//
// What is sent: the HTML FILE of the period being served (the same file viewers open in the app —
// self-contained, opens offline), with a caption holding the report code + title, data period and link.
// Telegram bots accept files up to 50 MB: larger files are gzipped; if still too big, only the link is
// sent (and the log says so).
//
// Schedules run on the installation's clock (tz.js, default Vietnam time). Check loop every 30 seconds. If
// the app restarts after the scheduled time it still catches up that day — but does NOT catch up for a
// scheduled time that passed before the schedule was created/edited (a 09:00 schedule created at 10:00
// waits until tomorrow).
//
// The token never reaches the browser, the log, or error messages.

import type { Dict, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import brandmark = require('../system/brandmark.js');
import liveDemo = require('../demo/livedemo.js');
import webhooks = require('./webhooks.js');
import path = require('node:path');
import zlib = require('node:zlib');
import crypto = require('node:crypto');
import { readBody, jsonTo } from '../lib/http-util.js';

let ctx: any = null;          // { DATA, isAdmin, reports(), filePath(id), periodOf(id), codeOf(id), titleOf(id) }
let book = { bots: [] as any[], hooks: [] as any[], jobs: [] as any[], log: [] as any[] };
const sending = new Set<any>();

// Another address: a Bot API server of your own (github.com/tdlib/telegram-bot-api), or a stand-in in the tests.
const API = String(process.env.DIXI_TELEGRAM_API || 'https://api.telegram.org').trim().replace(/\/+$/, '');
const TG_MAX = 50 * 1024 * 1024 - 64 * 1024;          // Bot API 50 MB cap, minus room for multipart
const TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;
const CHAT_RE = /^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ID_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;
import TZ = require('../lib/tz.js');
import { CSS as FRAME_CSS, TIP_JS } from '../system/dixi-ui.js';   // shared CSS for pages running inside the cockpit frame
const escTg = (v: string | null) => String(v == null ? '' : v).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' } as Dict<string>)[c]);

// ── encryption (same method and same key as connectors.js) ───────────────────
const secretKey = () => (process.env.DIXI_SECRET_KEY ? crypto.createHash('sha256').update(process.env.DIXI_SECRET_KEY).digest() : null);
function encrypt(s: string) {
  const k = secretKey();
  const raw = Buffer.from(String(s));
  if (!k) return { plain: raw.toString('base64') };
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(raw), c.final()]);
  return { enc: Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64') };
}
function decrypt(o: Dict) {
  if (!o) return '';
  if (o.plain) return Buffer.from(o.plain, 'base64').toString();
  const k = secretKey();
  if (!k) throw new Error('Token is encrypted but DIXI_SECRET_KEY is not set.');
  const b = Buffer.from(o.enc, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', k, b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString();
}

// ── ledger ─────────────────────────────────────────────────────────────────────
const bookFile = () => path.join(ctx.DATA, 'telegram.json');
function loadBook() {
  try {
    const d = JSON.parse(fs.readFileSync(bookFile(), 'utf8'));
    book = { bots: Array.isArray(d.bots) ? d.bots : [], hooks: Array.isArray(d.hooks) ? d.hooks : [], jobs: Array.isArray(d.jobs) ? d.jobs : [], log: Array.isArray(d.log) ? d.log : [] };
  } catch (e) { book = { bots: [] as any[], hooks: [] as any[], jobs: [] as any[], log: [] as any[] }; }
}
function saveBook() {
  fs.mkdirSync(path.dirname(bookFile()), { recursive: true });
  const tmpFile = bookFile() + '.tmp';
  fs.writeFileSync(tmpFile, JSON.stringify(book, null, 1), { mode: 0o600 });
  fs.renameSync(tmpFile, bookFile());
}
const bot = (id: string) => book.bots.find((b) => b.id === id);
const job = (id: string) => book.jobs.find((j) => j.id === id);
const hook = (id: string) => book.hooks.find((h) => h.id === id);
function appendLog(entry: any) {
  book.log.unshift(Object.assign({ at: Date.now() }, entry));
  if (book.log.length > 200) book.log.length = 200;
}

// ── local time ───────────────────────────────────────────────────────────────
const localDate = (ms: number) => new Date(TZ.toLocal(ms || Date.now()));   // read with getUTC*
const isoDayOf = (d: Date) => d.toISOString().slice(0, 10);
const tz = () => { const h = TZ.off(Date.now()) / 3600000; return 'UTC' + (h >= 0 ? '+' : '') + (Number.isInteger(h) ? h : h.toFixed(1)); };
/** Whether today is a send day for this schedule. */
function runsOn(j: Dict, d: Date) {
  const weekday = d.getUTCDay();                                   // 0 = Sunday
  if (j.repeat === 'weekdays') return weekday >= 1 && weekday <= 5;
  if (j.repeat === 'weekly') return (j.weekdays || []).includes(weekday);
  if (j.repeat === 'monthly') {
    const monthEnd = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    return d.getUTCDate() === Math.min(Number(j.monthDay) || 1, monthEnd);   // 31 → last day of the month
  }
  return true;                                                 // daily
}
/** TODAY's scheduled time (ms, real time), or 0 if nothing is sent today. */
function slotsOfToday(j: any, nowMs: number) {
  const d = localDate(nowMs);
  if (!runsOn(j, d)) return 0;
  const [h, m] = String(j.time).split(':').map(Number);
  return TZ.toUtc(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m));
}
function nextTime(j: Dict) {
  const now = Date.now();
  for (let i = 0; i < 40; i++) {
    const t = slotsOfToday(j, now + i * 86400000);
    if (t && t > now - 1 && (i > 0 || (j.lastKey !== isoDayOf(localDate(t))))) return t;
  }
  return 0;
}

// ── Telegram ─────────────────────────────────────────────────────────────────
function hideToken(s: any, token: string) { return token ? String(s).split(token).join('<token>') : String(s); }
async function callApi(token: string, method: string, body: any, timeoutMs?: number | undefined) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs || 30000);
  try {
    const r = await fetch(`${API}/bot${token}/${method}`, body instanceof FormData
      ? { method: 'POST', body, signal: ac.signal }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}), signal: ac.signal });
    const j = await r.json().catch(() => ({ ok: false, description: `HTTP ${r.status}` }));
    if (!j.ok) throw new Error(`Telegram: ${j.description || 'HTTP ' + r.status}`);
    return j.result;
  } catch (e) {
    throw new Error(hideToken(e.name === 'AbortError' ? 'Telegram did not respond in time.' : (e.message || e), token));
  } finally { clearTimeout(t); }
}
function targetOf(j: Dict) {
  const o: Dict = { chat_id: j.chatId };
  if (j.topicId) o.message_thread_id = Number(j.topicId);
  return o;
}
function reportLink(id: string) {
  const publicBase = String(process.env.DIXI_PUBLIC_URL || (process.env.DIXI_DOMAIN ? `https://${process.env.DIXI_DOMAIN}/` : '')).trim();
  return publicBase ? publicBase.replace(/\/?$/, '/') + 'r/' + encodeURIComponent(id) : '';
}

const publicUrl = () => reportLink('').replace(/r\/$/, '');

/** Send one schedule right now. Returns { ok, mode, bytes, error }. Never throws. */
async function send(j: Dict, reason: string) {
  if (sending.has(j.id)) return { ok: false, error: 'A send is already in progress.' };
  sending.add(j.id);
  const t0 = Date.now();
  const logResult = (result: Dict) => {
    appendLog(Object.assign({ job: j.id, report: j.report, why: reason, ms: Date.now() - t0 }, result));
    j.last = { at: Date.now(), ok: !!result.ok, mode: result.mode || '', error: result.error || '' };
    saveBook();
    return result;
  };
  try {
    if (j.hook) {                                              // Slack / Teams: text and a link; opening it signs the person in
      const url = reportLink(j.report), period = ctx.periodOf(j.report);
      if (!url) return logResult({ ok: false, error: 'Slack and Teams receive a link, and no public URL is set (DIXI_PUBLIC_URL).' });
      await sendTo({ kind: 'webhook', hook: j.hook }, { title: `${ctx.codeOf(j.report)} · ${ctx.titleOf(j.report) || j.report}`, link: { url, text: 'Open the report' },
        lines: [period ? [[`Period: ${period.replace(/T(\d{2})(\d{2})$/, ' $1:$2')}`]] : null, j.note ? [[j.note]] : null] });
      return logResult({ ok: true, mode: 'link' });
    }
    const b = bot(j.bot);
    if (!b) return logResult({ ok: false, error: `Bot "${j.bot}" no longer exists.` });
    let token;
    try { token = decrypt(b.token); } catch (e) { return logResult({ ok: false, error: e.message }); }
    const code = ctx.codeOf(j.report), title = ctx.titleOf(j.report) || j.report;
    const period = ctx.periodOf(j.report);
    const f = ctx.filePath(j.report);
    const link = reportLink(j.report);
    const lines = [`<b>${escTg(code)} · ${escTg(title)}</b>`];
    if (period) lines.push(`Period: ${escTg(period.replace(/T(\d{2})(\d{2})$/, ' $1:$2'))}`);
    if (j.note) lines.push(escTg(j.note));
    if (link) lines.push(`<a href="${escTg(link)}">Open in Dixi</a>`);
    const caption = lines.join('\n').slice(0, 1000);
    // Row-level security: the period file holds every row and a Telegram chat has no per-person scope, so send the
    // link only (opening it signs the person in and gives them their own rows).
    const rlsOn = !!(ctx.rlsOn && ctx.rlsOn(j.report));
    if (rlsOn && !link) return logResult({ ok: false, error: 'This report uses row-level security and can only be sent as a link. No public URL is set.' });
    if (j.format === 'link' || rlsOn || !f || !fs.existsSync(f)) {
      if (j.format !== 'link' && !link) return logResult({ ok: false, error: 'The report has no file, and no public URL is set to send a link.' });
      const note = j.format === 'link' ? '' : rlsOn ? '\n<i>(row-level security: link only)</i>' : '\n<i>(no file available)</i>';
      await callApi(token, 'sendMessage', Object.assign(targetOf(j), { text: caption + note, parse_mode: 'HTML', disable_web_page_preview: true }));
      return logResult({ ok: true, mode: 'link' });
    }
    let buf = brandmark.withTail(fs.readFileSync(f));   // «Powered by Dixi», as on every report page
    const safeFile = `${code} ${title}${period ? ' ' + period : ''}`.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120);
    let fileName2 = safeFile + '.html', mode = 'html';
    if (buf.length > TG_MAX) { buf = zlib.gzipSync(buf, { level: 9 }); fileName2 += '.gz'; mode = 'gzip'; }
    if (buf.length > TG_MAX) {
      if (!link) return logResult({ ok: false, error: `File is ${(buf.length / 1048576).toFixed(1)} MB gzipped, over the Telegram limit of 50 MB, and no public URL is set.` });
      await callApi(token, 'sendMessage', Object.assign(targetOf(j), { text: caption + '\n<i>(file over 50 MB: link only)</i>', parse_mode: 'HTML', disable_web_page_preview: true }));
      return logResult({ ok: true, mode: 'link-too-big', bytes: buf.length });
    }
    const fd = new FormData();
    for (const [k, v] of Object.entries(targetOf(j))) fd.append(k, String(v));
    fd.append('caption', caption);
    fd.append('parse_mode', 'HTML');
    fd.append('document', new Blob([buf], { type: mode === 'gzip' ? 'application/gzip' : 'text/html' }), fileName2);
    await callApi(token, 'sendDocument', fd, 5 * 60000);
    return logResult({ ok: true, mode, bytes: buf.length });
  } catch (e) {
    return logResult({ ok: false, error: String(e.message || e).slice(0, 500) });
  } finally { sending.delete(j.id); }
}

// ── scheduler loop ───────────────────────────────────────────────────────────
function tick() {
  if (liveDemo.ON) return;                                     // the live demo shows schedules, it sends nothing
  const now = Date.now();
  for (const j of book.jobs) {
    if (!j.enabled || sending.has(j.id)) continue;
    const todaySlot = slotsOfToday(j, now);
    if (!todaySlot || todaySlot > now) continue;
    if (todaySlot < (j.armedAt || 0)) continue;                       // scheduled time passed before the schedule was created/edited
    const key = isoDayOf(localDate(todaySlot));
    if (j.lastKey === key) continue;
    j.lastKey = key;                                            // mark BEFORE sending: on error, do not resend every 30 seconds
    saveBook();
    send(j, 'schedule').catch(() => {});
  }
}

function init(c: Dict) {
  ctx = c;
  loadBook();
  setInterval(() => { try { tick(); } catch (e) { console.log('[telegram] scheduler loop error:', e.message); } }, 30000).unref();
  console.log(`[telegram] ${book.jobs.filter((j) => j.enabled).length} schedule(s) enabled, time zone ${tz()}`);
}

// ── save ─────────────────────────────────────────────────────────────────────
function publicBot(b: Dict) {
  let tail = '', err = '';
  try { const t = decrypt(b.token); tail = '…' + t.slice(-4); } catch (e) { err = e.message; }
  return { id: b.id, name: b.name, username: b.username || '', tokenTail: tail, tokenError: err, usedBy: book.jobs.filter((j) => j.bot === b.id).map((j) => j.id) };
}
function publicJob(j: Dict) {
  return Object.assign({}, j, { reportCode: ctx.codeOf(j.report), reportTitle: ctx.titleOf(j.report), next: j.enabled ? nextTime(j) : 0, sending: sending.has(j.id) });
}
const publicHook = (h: any) => ({ id: h.id, name: h.name, kind: h.kind, usedBy: book.jobs.filter((j) => j.hook === h.id).length + (ctx.alertsOfHook ? ctx.alertsOfHook(h.id).length : 0) });
/** Form → { moi, cu, url } or an error text. An empty address keeps the saved one. */
function prepareHook(b: Dict) {
  const existing = b.id ? hook(String(b.id)) : null, name = String(b.name || '').trim().slice(0, 80), url = String(b.url || '').trim();
  if (b.id && !existing) return 'Not found.';
  const kind = existing ? existing.kind : String(b.kind || '');
  if (!webhooks.KINDS[kind]) return 'Select Slack or Microsoft Teams.';
  if (!name) return 'Enter a name, for example the channel.';
  if (!existing || url) { const problem = webhooks.checkUrl(kind, url); if (problem) return problem; }
  return { cu: existing, url: url || decrypt(existing.url), moi: { id: existing ? existing.id : 'wh-' + crypto.randomBytes(4).toString('hex'), name, kind, url: url ? encrypt(url) : existing.url } };
}
/** A message to a destination of alerts and schedules. Throws on failure. */
async function sendTo(to: Dict, m: Dict) {
  if (to.kind === 'telegram') return sendText(to.bot, to.chatId, to.topicId, webhooks.forTelegram(m));
  const h = to.kind === 'webhook' && hook(to.hook);
  if (!h) throw new Error('The channel no longer exists.');
  return webhooks.post(h.kind, decrypt(h.url), m);
}
async function saveBot(b: Dict) {
  const id = String(b.id || '').trim().toLowerCase();
  const name = String(b.name || '').trim().slice(0, 80);
  const token = String(b.token || '').trim();
  const existing = bot(id);
  if (b.isNew && existing) return 'This ID already exists.';
  if (!existing && !ID_RE.test(id)) return 'ID: 2–40 characters, a–z, 0–9 and "-".';
  if (!existing && !token) return 'Bot token is required.';
  if (token && !TOKEN_RE.test(token)) return 'Not a valid bot token (123456789:ABC…). Copy it from @BotFather.';
  let username = existing ? existing.username : '';
  if (token) {
    try { const me = await callApi(token, 'getMe', {}); username = me.username || ''; }
    catch (e) { return `Telegram rejected the token: ${e.message}`; }
  }
  const item = { id, name: name || username || id, username, token: token ? encrypt(token) : existing.token };
  if (existing) Object.assign(existing, item); else book.bots.push(item);
  saveBook();
  return null;
}
/** Validate and build a schedule from form data. Returns an error string, or { moi, cu }. Does NOT write
 *  the ledger — shared by «Save» and «Send test» (test send from an unsaved form). */
function prepareJob(b: Dict) {
  const id = String(b.id || '').trim().toLowerCase() || ('tg-' + crypto.randomBytes(3).toString('hex'));
  const existing = job(id);
  if (!existing && !ID_RE.test(id)) return 'ID: 2–40 characters, a–z, 0–9 and "-".';
  const report = String(b.report || '');
  if (!ctx.reports().some((r: Dict) => r.id === report)) return 'Select a report.';
  const viaHook = b.hook ? String(b.hook) : '';
  if (viaHook ? !hook(viaHook) : !bot(String(b.bot || ''))) return 'Select where to send.';
  const chatId = viaHook ? '' : String(b.chatId || '').trim();
  if (!viaHook && !CHAT_RE.test(chatId)) return 'Chat ID must be a number such as -1001234567890, or @channelname.';
  const topicId = viaHook ? '' : String(b.topicId || '').trim();
  if (topicId && !/^\d{1,12}$/.test(topicId)) return 'Topic ID must be a number (leave empty for the main chat).';
  const time = String(b.time || '').trim();
  if (!TIME_RE.test(time)) return 'Time must be HH:MM (24h).';
  const repeat = ['daily', 'weekdays', 'weekly', 'monthly'].includes(b.repeat) ? b.repeat : 'daily';
  const weekdays = Array.isArray(b.weekdays) ? [...new Set(b.weekdays.map(Number).filter((n: number) => n >= 0 && n <= 6))].sort() : [];
  if (repeat === 'weekly' && !weekdays.length) return 'Select at least one weekday.';
  const monthDay = Math.min(31, Math.max(1, Number(b.monthDay) || 1));
  const item = {
    id, report, bot: viaHook ? '' : String(b.bot), hook: viaHook, chatId, topicId, time, repeat, weekdays, monthDay,
    format: viaHook || b.format === 'link' ? 'link' : 'file',
    note: String(b.note || '').trim().slice(0, 300),
    enabled: b.enabled !== false,
    armedAt: Date.now(),               // scheduled times before this mark are not caught up
    lastKey: '',                       // editing the schedule (e.g. new time) allows sending again today at the new time
  };
  return { moi: item, cu: existing };
}
function saveJob(b: any) {
  const r = prepareJob(b);
  if (typeof r === 'string') return r;
  if (r.cu) Object.assign(r.cu, r.moi); else book.jobs.push(Object.assign(r.moi, { createdAt: Date.now() }));
  saveBook();
  return null;
}


// ── API ───────────────────────────────────────────────────────────────────────
function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  if (p !== '/telegram' && !p.startsWith('/_telegram')) return false;
  const json = jsonTo(res);
  if (!ctx.isAdmin(user)) {
    if (p === '/telegram') { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Admins only.'); }
    else json(403, { error: 'Admins only.' });
    return true;
  }
  if (req.method === 'GET' && p === '/telegram') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(page());
    return true;
  }
  if (req.method === 'GET' && p === '/_telegram') {
    json(200, {
      bots: book.bots.map(publicBot), hooks: book.hooks.map(publicHook), jobs: book.jobs.map(publicJob), log: book.log.slice(0, 50),
      reports: ctx.reports().map((r: Dict) => ({ id: r.id, code: ctx.codeOf(r.id), title: ctx.titleOf(r.id) || r.title || r.id, period: ctx.periodOf(r.id) })),
      encrypted: !!secretKey(), tz: tz(), now: Date.now(), publicUrl: reportLink('x') ? reportLink('').replace(/r\/$/, '') : '',
    });
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  readBody(req, 50000).then(async (b) => {
    if (!b || typeof b !== 'object') return json(400, { error: 'Invalid JSON.' });
    if (p === '/_telegram/bot') { const problem = await saveBot(b); return problem ? json(400, { error: problem }) : json(200, { ok: true }); }
    if (p === '/_telegram/bot/delete') {
      const it = bot(String(b.id || ''));
      if (!it) return json(404, { error: 'Not found.' });
      const usedBy = book.jobs.filter((j) => j.bot === it.id).map((j) => j.id);
      const warning = ctx.alertsOf ? ctx.alertsOf(it.id) : [];
      if (warning.length) return json(409, { error: `Used by alerts: ${warning.slice(0, 5).join(', ')}. Delete or reassign these alerts first.` });
      if (usedBy.length) return json(409, { error: `Used by schedules: ${usedBy.join(', ')}. Delete or reassign these schedules first.` });
      book.bots = book.bots.filter((x) => x !== it); saveBook();
      return json(200, { ok: true });
    }
    if (p === '/_telegram/hook' || p === '/_telegram/hook/test') {
      const r = prepareHook(b); if (typeof r === 'string') return json(400, { error: r });
      if (p.endsWith('/test')) {
        try { await webhooks.post(r.moi.kind, r.url, { icon: '🔔', title: 'Test message from Dixi', lines: [[['Reports and alerts sent to '], [r.moi.name, true], [' arrive here.']]], link: publicUrl() ? { url: publicUrl(), text: 'Open Dixi' } : null }); return json(200, { ok: true }); }
        catch (e) { return json(200, { ok: false, error: e.message }); }
      }
      if (r.cu) Object.assign(r.cu, r.moi); else book.hooks.push(r.moi);
      saveBook(); return json(200, { ok: true, id: r.moi.id });
    }
    if (p === '/_telegram/hook/delete') {
      const it = hook(String(b.id || '')); if (!it) return json(404, { error: 'Not found.' });
      const n = publicHook(it).usedBy;
      if (n) return json(409, { error: `${n} ${n === 1 ? 'schedule or alert uses' : 'schedules or alerts use'} "${it.name}". Delete or change ${n === 1 ? 'it' : 'them'} first.` });
      book.hooks = book.hooks.filter((x) => x !== it); saveBook(); return json(200, { ok: true });
    }
    // Find chat ID: read recent messages the bot received (add the bot to the group, then post a message in the topic).
    if (p === '/_telegram/bot/chats') {
      const it = bot(String(b.id || ''));
      if (!it) return json(404, { error: 'Not found.' });
      try {
        const ups = await callApi(decrypt(it.token), 'getUpdates', { limit: 100, timeout: 0, allowed_updates: ['message', 'channel_post', 'my_chat_member'] });
        const gap = new Map();
        for (const u of ups || []) {
          const m = u.message || u.channel_post || u.my_chat_member;
          if (!m || !m.chat) continue;
          const topic = m.is_topic_message ? m.message_thread_id : '';
          const k = m.chat.id + '|' + topic;
          gap.set(k, { chatId: String(m.chat.id), type: m.chat.type, title: m.chat.title || [m.chat.first_name, m.chat.last_name].filter(Boolean).join(' ') || m.chat.username || '',
            topicId: topic ? String(topic) : '', topicName: (m.reply_to_message && m.reply_to_message.forum_topic_created && m.reply_to_message.forum_topic_created.name) || '',
            text: String(m.text || '').slice(0, 60), at: (m.date || 0) * 1000 });
        }
        return json(200, { ok: true, chats: [...gap.values()].sort((a, c) => c.at - a.at) });
      } catch (e) { return json(200, { ok: false, error: e.message }); }
    }
    if (p === '/_telegram/job') { const problem = saveJob(b); return problem ? json(400, { error: problem }) : json(200, { ok: true }); }
    if (p === '/_telegram/job/delete') {
      const it = job(String(b.id || ''));
      if (!it) return json(404, { error: 'Not found.' });
      book.jobs = book.jobs.filter((x) => x !== it); saveBook();
      return json(200, { ok: true });
    }
    if (p === '/_telegram/job/toggle') {
      const it = job(String(b.id || ''));
      if (!it) return json(404, { error: 'Not found.' });
      it.enabled = !!b.enabled; it.armedAt = Date.now(); saveBook();
      return json(200, { ok: true });
    }
    // Test send from the form WITHOUT saving the schedule: the user sees the message land in the right group/topic before pressing Save.
    if (p === '/_telegram/test') {
      const r = prepareJob(Object.assign({}, b, { id: b.id || 'draft' }));
      if (typeof r === 'string') return json(400, { error: r });
      return json(200, await send(Object.assign({}, r.moi, { id: r.moi.id + '-test' }), 'test'));
    }
    if (p === '/_telegram/job/send') {
      const it = job(String(b.id || ''));
      if (!it) return json(404, { error: 'Not found.' });
      return json(200, await send(it, 'manual'));
    }
    json(404, { error: 'not found' });
  }).catch((e) => json(400, { error: String(e && e.message || e) }));
  return true;
}

// ── page ──────────────────────────────────────────────────────────────────────
// All UI text in English (12.12.2026: English is the canonical UI text; translations are layered on top) —
// same UI rule as the cockpit and Connections.
// The page runs INSIDE the cockpit frame (keeps the left menu, see cockpit-core/page.js view «tele»). Opening
// /telegram directly redirects to ./#telegram so the menu is still there.
// The page order follows the order of the work: Bots → Schedules → Delivery log.
function page() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Telegram delivery</title>
<script src="_i18n.js"></script>
<script>if (window.top === window) location.replace('./#telegram');</script>
<style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}${FRAME_CSS()}</style></head><body>
<div id="flash" role="status" aria-live="polite"></div>
<div class="toolbar"><h1>Channels</h1><span class="sub">Report delivery · Telegram, Slack, Microsoft Teams</span></div>
<p class="note">A message when a number crosses a limit is set in the report itself: open its panel, <b>Schedule → Alerts</b>. It uses the channels below.</p>
<div id="warn"></div>

<section>
  <div class="sec-h"><h2><span class="step">1</span>Telegram bots</h2><span class="spacer"></span><button class="pri" id="addBot">+ Add bot</button></div>
  <p class="note">Create a bot with <b>@BotFather</b>, enter its token here and add the bot to the group or channel.</p>
  <table class="fit"><thead><tr><th>Bot</th><th class="c2" style="width:24%">Username</th><th class="c3" style="width:120px">Token</th><th style="width:120px">Used by</th><th style="width:160px"></th></tr></thead><tbody id="bots"><tr><td colspan="5" class="note">Loading…</td></tr></tbody></table>
</section>

<section>
  <div class="sec-h"><h2><span class="step">2</span>Slack and Teams</h2><span class="spacer"></span><button class="pri" id="addHook">+ Add channel</button></div>
  <p class="note">One webhook per channel. Slack and Teams receive the message and a link; the link asks people to sign in. <a href="help/slack-teams" target="_blank" rel="noopener">How to create a webhook</a></p>
  <table class="fit"><thead><tr><th>Channel</th><th style="width:30%">Service</th><th style="width:120px">Used by</th><th style="width:160px"></th></tr></thead><tbody id="hooks"></tbody></table>
</section>

<section>
  <div class="sec-h"><h2><span class="step">3</span>Schedules</h2>
    <span class="tip" tabindex="0" title="">ⓘ<span class="tip-b">Sends the report at the scheduled time (<span id="tz"></span>): to Telegram as an HTML file, which opens without signing in, or as a link; to Slack and Teams as a link.</span></span>
    <span class="spacer"></span><button class="pri" id="addJob">+ Add schedule</button></div>
  <table class="fit"><thead><tr><th style="width:40px"></th><th>Report</th><th class="c3" style="width:19%">To</th><th style="width:15%">Schedule</th><th class="c3" style="width:100px">Next</th><th class="c2" style="width:13%">Last</th><th style="width:152px"></th></tr></thead><tbody id="jobs"><tr><td colspan="7" class="note">Loading…</td></tr></tbody></table>
</section>

<section>
  <div class="sec-h"><h2><span class="step">4</span>Recent deliveries</h2></div>
  <table class="fit"><thead><tr><th style="width:110px">Time</th><th class="c2" style="width:27%">Schedule</th><th style="width:24%">Report</th><th>Result</th><th style="width:100px"></th></tr></thead><tbody id="log"></tbody></table>
</section>

<dialog id="bForm">
  <div class="dlg-h" id="bTitle">Add bot</div>
  <div class="dlg-b"><div class="grid">
    <label for="bName">Name <span class="req">*</span></label><div><input id="bName" placeholder="e.g. Sales bot"><div class="err" data-for="bName"></div></div>
    <label for="bId">ID <span class="req">*</span></label><div><input id="bId" placeholder="sales-bot"><div class="hint" id="bIdHint">Cannot be changed after saving.</div><div class="err" data-for="bId"></div></div>
    <label for="bToken">Bot token <span class="req">*</span></label><div><input id="bToken" type="password" autocomplete="new-password" placeholder="123456789:ABC…"><div class="hint">Encrypted and not displayed again.</div><div class="err" data-for="bToken"></div></div>
  </div></div>
  <div class="dlg-f"><span id="bMsg" class="msg"></span><span class="spacer"></span><button id="bCancel">Cancel</button><button class="pri" id="bSave">Save &amp; check</button></div>
</dialog>

<dialog id="hForm">
  <div class="dlg-h" id="hTitle">Add channel</div>
  <div class="dlg-b"><div class="grid">
    <label for="hKind">Service</label><select id="hKind"><option value="slack">Slack</option><option value="teams">Microsoft Teams</option></select>
    <label for="hName">Name <span class="req">*</span></label><div><input id="hName" maxlength="80" placeholder="e.g. #sales-daily"><div class="err" data-for="hName"></div></div>
    <label for="hUrl">Webhook URL <span class="req">*</span></label><div><input id="hUrl" type="password" autocomplete="new-password"><div class="hint">Encrypted and not displayed again. Anyone who has it can post in the channel.</div><div class="hint" id="hHow"></div><div class="err" data-for="hUrl"></div></div>
  </div></div>
  <div class="dlg-f"><span id="hMsg" class="msg"></span><span class="spacer"></span><button id="hTest">Send test</button><button id="hCancel">Cancel</button><button class="pri" id="hSave">Save</button></div>
</dialog>

<dialog id="jForm">
  <div class="dlg-h" id="jTitle">Add schedule</div>
  <div class="dlg-b"><div class="grid">
    <label for="jReport">Report <span class="req">*</span></label><div><select id="jReport"></select><div class="err" data-for="jReport"></div></div>
    <label for="jBot">Send to <span class="req">*</span></label><select id="jBot"></select>
    <label for="jChat" class="tgo">Chat ID <span class="req">*</span></label><div class="tgo">
      <div class="row0"><input id="jChat" placeholder="-1001234567890 or @channelname" style="flex:1"><button id="jFind" type="button">Find chat ID</button></div>
      <div class="err" data-for="jChat"></div>
      <details class="how"><summary>Finding the chat ID</summary>
        <p class="note">1. Add the bot to the group (for a channel, make it an admin). 2. Send
        <code>/start@bot_name</code> in the group or topic. 3. Click <b>Find chat ID</b> and select a chat.</p></details>
      <div id="chats"></div>
    </div>
    <label for="jTopic" class="tgo">Topic ID</label><div class="tgo"><input id="jTopic" placeholder="Leave empty for the main chat"><div class="err" data-for="jTopic"></div></div>
    <label for="jTime">Time <span class="req">*</span></label><input id="jTime" type="time" value="08:00" style="width:140px">
    <label for="jRepeat">Repeat</label><select id="jRepeat"><option value="daily">Every day</option><option value="weekdays">Weekdays (Mon–Fri)</option><option value="weekly">Weekly on…</option><option value="monthly">Monthly on day…</option></select>
    <label id="jDaysL">Weekdays</label><div><div class="days" id="jDays"></div><div class="err" data-for="jDays"></div></div>
    <label id="jMdL" for="jMd">Day of month</label><input id="jMd" type="number" min="1" max="31" value="1" style="width:100px">
    <label for="jFormat" class="tgo">Send</label><select id="jFormat" class="tgo"><option value="file">Report file (HTML) + link</option><option value="link">Link only</option></select>
    <label for="jNote">Note</label><input id="jNote" maxlength="300" placeholder="Additional line in the message (optional)">
    <label for="jOn">Enabled</label><div><input id="jOn" type="checkbox" checked></div>
  </div></div>
  <div class="dlg-f"><span id="jMsg" class="msg"></span><span class="spacer"></span><button id="jTest" title="Send one test message without saving">Send test</button><button id="jCancel">Cancel</button><button class="pri" id="jSave">Save</button></div>
</dialog>

<script>
${TZ.CLIENT}
(function(){
var S = {}, $ = function(s){ return document.querySelector(s); };
var esc = function(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); };
var DAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
function post(p, b){ return fetch(p, {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(b)})
  .then(function(r){ return r.json().then(function(j){ if(!r.ok) throw new Error(j.error || ('HTTP '+r.status)); return j; }); }); }
// In-page notice, instead of the browser's alert().
var flashT;
function flash(msg, bad){ var f = $('#flash'); f.className = 'on ' + (bad ? 'bad' : 'ok'); f.textContent = msg; clearTimeout(flashT); flashT = setTimeout(function(){ f.className = ''; }, bad ? 7000 : 3500); }
function slug(s){ return String(s||'').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/đ/g,'d').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,40); }
function showError(id, msg){ var e = document.querySelector('.err[data-for="'+id+'"]'); if (e) e.textContent = msg || ''; var i = document.getElementById(id); if (i && i.classList) i.classList.toggle('bad-in', !!msg); return !msg; }
function clearErrors(dlg){ Array.prototype.forEach.call(dlg.querySelectorAll('.err'), function(e){ e.textContent=''; }); Array.prototype.forEach.call(dlg.querySelectorAll('.bad-in'), function(e){ e.classList.remove('bad-in'); }); }
// Size as people read it: 18 KB, not «0.0 MB» (a small report is not an empty file).
function sizeText(n){ return n >= 1048576 ? (n/1048576).toFixed(1)+' MB' : Math.max(1, Math.round(n/1024))+' KB'; }
var MODE = { html: 'HTML file', gzip: 'gzipped file', link: 'link only', 'link-too-big': 'link (file over 50 MB)' };
function timeText(ms){ if(!ms) return ''; return new Date(Number(ms) + dixiOff(ms)).toLocaleString('en-GB', {day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'UTC'}); }   // the clock of Dixi, like the schedules beside it
function whenText(j){
  return j.time + ' · ' + (j.repeat === 'weekdays' ? 'Mon–Fri' : j.repeat === 'weekly' ? (j.weekdays||[]).map(function(n){ return DAYS[n]; }).join(', ')
    : j.repeat === 'monthly' ? 'day ' + j.monthDay + ' monthly' : 'daily');
}
function load(){ return fetch('_telegram').then(function(r){ return r.json(); }).then(function(d){ S = Object.assign(S, d); render(); }); }
function render(){
  $('#tz').textContent = 'time zone ' + S.tz;
  $('#warn').innerHTML = (S.encrypted ? '' : '<div class="warn">DIXI_SECRET_KEY is not set. Bot tokens are stored unencrypted.</div>')
    + (S.publicUrl ? '' : '<div class="warn amber">DIXI_PUBLIC_URL or DIXI_DOMAIN is not set. Messages do not include a report link.</div>');
  var hasBot = S.bots.length > 0, hasChannel = hasBot || S.hooks.length > 0;
  $('#addJob').disabled = !hasChannel;
  $('#addJob').title = hasChannel ? '' : 'Add a bot or a channel first';
  $('#hooks').innerHTML = S.hooks.length ? S.hooks.map(function(h){
    return '<tr><td class="nm"><b>'+esc(h.name)+'</b></td><td>'+esc(DV[h.kind])+'</td><td>'+(h.usedBy || '<span class="note">—</span>')+'</td>'
      +'<td class="act"><button data-eh="'+esc(h.id)+'">Edit</button> <button class="del" data-dh="'+esc(h.id)+'">Delete</button></td></tr>';
  }).join('') : '<tr><td colspan="4" class="note">No Slack or Teams channels.</td></tr>';
  $('#bots').innerHTML = hasBot ? S.bots.map(function(b){
    return '<tr><td class="nm"><b>'+esc(b.name)+'</b><div class="note"><code>'+esc(b.id)+'</code></div></td><td class="c2">'+(b.username?'@'+esc(b.username):'')+'</td><td class="'+(b.tokenError?'':'c3')+'">'+(b.tokenError?'<span class="bad">'+esc(b.tokenError)+'</span>':esc(b.tokenTail))+'</td>'
      +'<td>'+(b.usedBy.length?b.usedBy.length+' schedule'+(b.usedBy.length>1?'s':''):'<span class="note">—</span>')+'</td>'
      +'<td class="act"><button data-eb="'+esc(b.id)+'">Edit</button> <button class="del" data-db="'+esc(b.id)+'">Delete</button></td></tr>';
  }).join('') : '<tr><td colspan="5"><div class="empty">No bots. <button class="pri" data-addbot="1">+ Add bot</button></div></td></tr>';
  $('#jobs').innerHTML = S.jobs.length ? S.jobs.map(function(j){
    var l = j.last;
    return '<tr class="'+(j.enabled?'':'off')+'"><td class="ck"><input type="checkbox" data-on="'+esc(j.id)+'"'+(j.enabled?' checked':'')+' title="Enabled" aria-label="Enabled"></td>'
      +'<td class="nm"><b>'+esc(j.reportCode)+'</b> '+esc(j.reportTitle)+(j.note?'<div class="note">'+esc(j.note)+'</div>':'')+'</td>'
      +'<td class="c3">'+(j.hook ? esc(channelName(j)) : '<code>'+esc(j.chatId)+'</code>'+(j.topicId?' · topic <code>'+esc(j.topicId)+'</code>':''))+'<div class="note">'+(j.hook ? 'link' : 'via '+esc(j.bot)+' · '+(j.format==='link'?'link':'file'))+'</div></td>'
      +'<td>'+esc(whenText(j))+'</td><td class="c3">'+(j.sending?'<span class="pill">sending…</span>':esc(timeText(j.next)))+'</td>'
      +'<td class="'+(l&&!l.ok?'':'c2')+'">'+(l?(l.ok?'<span class="ok">✓</span> ':'<span class="bad">✗</span> ')+esc(timeText(l.at))+(l.error?'<div class="bad note">'+esc(l.error)+'</div>':''):'<span class="note">—</span>')+'</td>'
      +'<td class="act"><button data-send="'+esc(j.id)+'">Send now</button> <details class="more"><summary aria-label="More actions" title="More">⋯</summary><div class="menu"><button data-ej="'+esc(j.id)+'">Edit</button><button class="del" data-dj="'+esc(j.id)+'">Delete</button></div></details></td></tr>';
  }).join('') : '<tr><td colspan="7"><div class="empty">'+(hasChannel ? 'No schedules. <button class="pri" data-addjob="1">+ Add schedule</button>' : 'Add a bot or a channel first.')+'</div></td></tr>';
  var jobById = {}; S.jobs.forEach(function(j){ jobById[j.id] = j; });
  var reportNames = {}; S.reports.forEach(function(r){ reportNames[r.id] = r.title || r.id; });
  $('#log').innerHTML = S.log.length ? S.log.map(function(x){
    var j = jobById[x.job], isTest = /-test$/.test(String(x.job));
    var schedText = isTest ? 'Test send' : j ? 'To '+(j.hook ? esc(channelName(j)) : '<code>'+esc(j.chatId)+'</code>')+' · '+esc(whenText(j)) : '<span class="note">(deleted schedule)</span>';
    return '<tr><td>'+esc(timeText(x.at))+'</td><td class="c2">'+schedText+' <span class="note">· '+esc(x.why)+'</span></td>'
      +'<td>'+(reportNames[x.report] ? esc(reportNames[x.report]) : esc(x.report)+' <span class="note">(deleted report)</span>')+'</td><td>'
      +(x.ok?'<span class="ok">✓ '+esc(MODE[x.mode] || x.mode)+(x.bytes?' · '+sizeText(x.bytes):'')+'</span>':'<span class="bad">✗ Failed</span><div class="note bad">'+esc(x.error)+'</div>')+'</td>'
      +'<td class="act">'+(!x.ok && jobById[x.job] ? '<button data-send="'+esc(x.job)+'">Resend</button>' : '')+'</td></tr>';
  }).join('') : '<tr><td colspan="5" class="note">No deliveries recorded.</td></tr>';
}
// ── bot ──
function openBot(b){
  S.eb = b || null; clearErrors($('#bForm')); $('#bTitle').textContent = b ? 'Edit bot' : 'Add bot';
  $('#bId').value = b ? b.id : ''; $('#bId').disabled = !!b; $('#bId').dataset.tay = b ? '1' : '';
  $('#bIdHint').textContent = b ? 'Cannot be changed.' : 'Cannot be changed after saving.';
  $('#bName').value = b ? b.name : '';
  $('#bToken').value = ''; $('#bToken').placeholder = b ? 'Saved ('+b.tokenTail+'). Leave empty to keep the saved value.' : '123456789:ABC…';
  $('#bMsg').textContent = ''; $('#bForm').showModal(); $('#bName').focus();
}
function checkBot(){
  var ok = true, id = $('#bId').value.trim();
  ok = showError('bName', $('#bName').value.trim() ? '' : 'Required.') && ok;
  if (!S.eb) {
    ok = showError('bId', !id ? 'Required.' : !/^[a-z0-9][a-z0-9-]{1,39}$/.test(id) ? '2–40 characters: a–z, 0–9, "-".'
      : S.bots.some(function(b){ return b.id === id; }) ? 'This ID is already used.' : '') && ok;
    ok = showError('bToken', /^\\d+:[\\w-]{20,}$/.test($('#bToken').value.trim()) ? '' : 'Enter the full token from @BotFather (123456789:ABC…).') && ok;
  }
  return ok;
}
function saveBot(){
  if (!checkBot()) return;
  $('#bMsg').textContent = 'Checking with Telegram…'; $('#bSave').disabled = true;
  post('_telegram/bot', { id: $('#bId').value.trim(), name: $('#bName').value.trim(), token: $('#bToken').value.trim(), isNew: !S.eb })
    .then(function(){ $('#bForm').close(); flash('Bot saved.'); return load(); })
    .catch(function(e){ $('#bMsg').innerHTML = '<span class="bad">'+esc(e.message)+'</span>'; })
    .then(function(){ $('#bSave').disabled = false; });
}
// ── Slack / Teams ──
var DV = { slack: 'Slack', teams: 'Microsoft Teams' };
var HOW_TO = { slack: 'Slack app → Incoming Webhooks → Add New Webhook. It starts with https://hooks.slack.com/.', teams: 'In the channel: ⋯ → Workflows → "Send webhook alerts to a channel" → copy the URL.' };
function channelName(j){ var h = S.hooks.filter(function(x){ return x.id === j.hook; })[0]; return h ? h.name + ' (' + DV[h.kind] + ')' : 'deleted channel'; }
function drawHowTo(){ $('#hHow').textContent = HOW_TO[$('#hKind').value]; }
function openHook(h){
  S.eh = h || null; clearErrors($('#hForm')); $('#hTitle').textContent = h ? 'Edit channel' : 'Add channel';
  $('#hKind').value = h ? h.kind : 'slack'; $('#hKind').disabled = !!h; $('#hName').value = h ? h.name : ''; $('#hUrl').value = '';
  $('#hUrl').placeholder = h ? 'Leave empty to keep the saved URL.' : 'https://…'; drawHowTo(); $('#hMsg').textContent = ''; $('#hForm').showModal(); $('#hName').focus();
}
function sendHook(url, busyText, onDone){
  showError('hName', ''); showError('hUrl', '');
  $('#hMsg').textContent = busyText; $('#hTest').disabled = $('#hSave').disabled = true;
  post(url, { id: S.eh ? S.eh.id : '', kind: $('#hKind').value, name: $('#hName').value.trim(), url: $('#hUrl').value.trim() }).then(onDone)
    .catch(function(e){ $('#hMsg').textContent = ''; showError(/name/.test(e.message) && !$('#hName').value.trim() ? 'hName' : 'hUrl', e.message); })
    .then(function(){ $('#hTest').disabled = $('#hSave').disabled = false; });
}
// ── schedule ──
function drawChannel(){ var h = $('#jBot').value.indexOf('hook:') === 0; Array.prototype.forEach.call(document.querySelectorAll('#jForm .tgo'), function(x){ x.hidden = h; }); }
function drawDays(){
  var r = $('#jRepeat').value;
  $('#jDaysL').hidden = $('#jDays').parentNode.hidden = r !== 'weekly';
  $('#jMdL').hidden = $('#jMd').hidden = r !== 'monthly';
}
function openJob(j){
  if (!S.bots.length && !S.hooks.length) { flash('Add a bot or a channel first.', true); return; }
  S.ej = j || null; clearErrors($('#jForm')); $('#jTitle').textContent = j ? 'Edit schedule' : 'Add schedule'; $('#chats').innerHTML = '';
  $('#jReport').innerHTML = S.reports.length ? S.reports.map(function(r){ return '<option value="'+esc(r.id)+'">'+esc(r.code)+' · '+esc(r.title)+(r.period?' ('+esc(r.period)+')':' (no file)')+'</option>'; }).join('')
    : '<option value="">No reports</option>';
  $('#jBot').innerHTML = S.bots.map(function(b){ return '<option value="'+esc(b.id)+'">Telegram · '+esc(b.name)+(b.username?' (@'+esc(b.username)+')':'')+'</option>'; }).join('')
    + S.hooks.map(function(h){ return '<option value="hook:'+esc(h.id)+'">'+esc(DV[h.kind])+' · '+esc(h.name)+'</option>'; }).join('');
  $('#jDays').innerHTML = [1,2,3,4,5,6,0].map(function(n){ return '<label><input type="checkbox" value="'+n+'"'+(j && (j.weekdays||[]).indexOf(n)>=0?' checked':'')+'> '+DAYS[n]+'</label>'; }).join('');
  if (j) { $('#jReport').value = j.report; $('#jBot').value = j.hook ? 'hook:' + j.hook : j.bot; }
  $('#jChat').value = j ? j.chatId : ''; $('#jTopic').value = j ? j.topicId : ''; $('#jTime').value = j ? j.time : '08:00';
  $('#jRepeat').value = j ? j.repeat : 'daily'; $('#jMd').value = j ? j.monthDay : 1; $('#jFormat').value = j ? j.format : 'file';
  $('#jNote').value = j ? (j.note || '') : ''; $('#jOn').checked = j ? j.enabled : true;
  drawDays(); drawChannel(); $('#jMsg').textContent = ''; $('#jForm').showModal();
}
function formJob(){
  var channel = $('#jBot').value, h = channel.indexOf('hook:') === 0 ? channel.slice(5) : '';
  return { id: S.ej ? S.ej.id : '', report: $('#jReport').value, bot: h ? '' : channel, hook: h, chatId: $('#jChat').value.trim(), topicId: $('#jTopic').value.trim(),
    time: $('#jTime').value, repeat: $('#jRepeat').value, monthDay: Number($('#jMd').value), format: $('#jFormat').value, note: $('#jNote').value, enabled: $('#jOn').checked,
    weekdays: Array.prototype.map.call(document.querySelectorAll('#jDays input:checked'), function(x){ return Number(x.value); }) };
}
function checkJob(b){
  var ok = true;
  ok = showError('jReport', b.report ? '' : 'Select a report.') && ok;
  ok = showError('jChat', b.hook ? '' : !b.chatId ? 'Required. Use Find chat ID.' : /^(-?\\d{1,20}|@[A-Za-z0-9_]{5,32})$/.test(b.chatId) ? '' : 'Must be a number such as -1001234567890, or @channelname.') && ok;
  ok = showError('jTopic', b.hook || !b.topicId || /^\\d{1,12}$/.test(b.topicId) ? '' : 'Must be a number. Leave empty for the main chat.') && ok;
  ok = showError('jDays', b.repeat !== 'weekly' || b.weekdays.length ? '' : 'Select at least one day.') && ok;
  return ok;
}
function saveJob(){
  var b = formJob(); if (!checkJob(b)) return;
  $('#jMsg').textContent = 'Saving…';
  post('_telegram/job', b).then(function(){ $('#jForm').close(); flash('Schedule saved.'); return load(); })
    .catch(function(e){ $('#jMsg').innerHTML = '<span class="bad">'+esc(e.message)+'</span>'; });
}
function testJob(){
  var b = formJob(); if (!checkJob(b)) return;
  $('#jMsg').textContent = 'Sending a test…'; $('#jTest').disabled = true;
  post('_telegram/test', b).then(function(r){
    $('#jMsg').innerHTML = r.ok ? '<span class="ok">✓ Sent ('+esc(r.mode)+'). Check the chat.</span>' : '<span class="bad">✗ '+esc(r.error)+'</span>';
    load();
  }).catch(function(e){ $('#jMsg').innerHTML = '<span class="bad">'+esc(e.message)+'</span>'; })
    .then(function(){ $('#jTest').disabled = false; });
}
function findChat(){
  $('#chats').textContent = 'Reading recent bot messages…';
  post('_telegram/bot/chats', { id: $('#jBot').value }).then(function(r){
    if (!r.ok) { $('#chats').innerHTML = '<span class="bad">'+esc(r.error)+'</span>'; return; }
    if (!r.chats.length) { $('#chats').innerHTML = 'No messages found. Send <code>/start@bot_name</code> in the group or topic, then click Find chat ID again.'; return; }
    $('#chats').innerHTML = 'Select a chat:<br>' + r.chats.map(function(c){
      return '<button type="button" class="chip" data-cid="'+esc(c.chatId)+'" data-tid="'+esc(c.topicId)+'">'+esc(c.title||c.chatId)+' <span class="note">'+esc(c.type)
        +(c.topicId?' · topic '+esc(c.topicId)+(c.topicName?' "'+esc(c.topicName)+'"':''):'')+' · '+esc(c.chatId)+'</span></button>';
    }).join('');
  }).catch(function(e){ $('#chats').innerHTML = '<span class="bad">'+esc(e.message)+'</span>'; });
}
function sendNow(t, id){
  t.disabled = true; var oldText = t.textContent; t.textContent = 'Sending…';
  post('_telegram/job/send', { id: id }).then(function(r){ flash(r.ok ? 'Sent.' : 'Not sent: ' + r.error, !r.ok); })
    .catch(function(err){ flash(err.message, true); }).then(function(){ t.textContent = oldText; t.disabled = false; return load(); });
}
${TIP_JS}
document.addEventListener('click', function(e){
  // Close an open «⋯» menu when clicking anywhere else, and after choosing an action.
  Array.prototype.forEach.call(document.querySelectorAll('details.more[open]'), function(m){ if (!m.contains(e.target) || e.target.closest('button')) m.open = false; });
  var t = e.target.closest('button,input[type=checkbox]'); if (!t) return;
  if (t.id === 'addBot' || t.hasAttribute('data-addbot')) openBot(null);
  if (t.id === 'bCancel') $('#bForm').close();
  if (t.id === 'bSave') saveBot();
  if (t.id === 'addHook') openHook(null);
  if (t.id === 'hCancel') $('#hForm').close();
  if (t.id === 'hSave') sendHook('_telegram/hook', 'Saving…', function(){ $('#hForm').close(); flash('Channel saved.'); return load(); });
  if (t.id === 'hTest') sendHook('_telegram/hook/test', 'Sending a test…', function(r){ $('#hMsg').innerHTML = r.ok ? '<span class="ok">✓ Sent. Check the channel.</span>' : '<span class="bad">✗ '+esc(r.error)+'</span>'; });
  if (t.dataset.eh) openHook(S.hooks.filter(function(x){ return x.id === t.dataset.eh; })[0]);
  if (t.dataset.dh && confirm('Delete this channel?')) post('_telegram/hook/delete', { id: t.dataset.dh }).then(function(){ flash('Channel deleted.'); }).catch(function(err){ flash(err.message, true); }).then(load);
  if (t.id === 'addJob' || t.hasAttribute('data-addjob')) openJob(null);
  if (t.id === 'jCancel') $('#jForm').close();
  if (t.id === 'jSave') saveJob();
  if (t.id === 'jTest') testJob();
  if (t.id === 'jFind') findChat();
  if (t.dataset.cid) { $('#jChat').value = t.dataset.cid; $('#jTopic').value = t.dataset.tid || ''; showError('jChat',''); }
  if (t.dataset.eb) openBot(S.bots.filter(function(x){ return x.id === t.dataset.eb; })[0]);
  if (t.dataset.db) {
    var bt = S.bots.filter(function(x){ return x.id === t.dataset.db; })[0];
    if (confirm('Delete bot "'+t.dataset.db+'"?' + (bt && bt.usedBy.length ? '\\n\\n'+bt.usedBy.length+' schedule(s) use this bot and will stop sending.' : '')))
      post('_telegram/bot/delete', { id: t.dataset.db }).then(function(){ flash('Bot deleted.'); }).catch(function(err){ flash(err.message, true); }).then(load);
  }
  if (t.dataset.ej) openJob(S.jobs.filter(function(x){ return x.id === t.dataset.ej; })[0]);
  if (t.dataset.dj && confirm('Delete this schedule?')) post('_telegram/job/delete', { id: t.dataset.dj }).then(function(){ flash('Schedule deleted.'); }).catch(function(err){ flash(err.message, true); }).then(load);
  if (t.dataset.on) post('_telegram/job/toggle', { id: t.dataset.on, enabled: t.checked }).catch(function(err){ flash(err.message, true); }).then(load);
  if (t.dataset.send) sendNow(t, t.dataset.send);
});
$('#bName').addEventListener('input', function(){ if (!S.eb && !$('#bId').dataset.tay) { $('#bId').value = slug(this.value); showError('bId', ''); } showError('bName', ''); });
$('#bId').addEventListener('input', function(){ this.dataset.tay = '1'; });
$('#jRepeat').addEventListener('change', drawDays); $('#jBot').addEventListener('change', drawChannel); $('#hKind').addEventListener('change', drawHowTo);
load(); setInterval(function(){ if (!document.querySelector('dialog[open]')) load(); }, 30000);
})();
</script></body></html>`;
}

/** For the Health page (health.js): bots and the last result of every schedule — no tokens. */
function status() {
  return { bots: book.bots.map((b) => ({ id: b.id, name: b.name })), hooks: book.hooks.map((h) => ({ id: h.id, name: h.name, kind: h.kind })),
    jobs: book.jobs.map((j) => ({ id: j.id, report: j.report, enabled: !!j.enabled, last: j.last || null })) };
}
/** Send a plain HTML text message with one of the saved bots (Health alerts). Throws on failure. */
async function sendText(botId: string, chatId: any, topicId: any, html: string) {
  const b = bot(botId);
  if (!b) throw new Error(`Bot "${botId}" no longer exists.`);
  if (!CHAT_RE.test(String(chatId || ''))) throw new Error('Invalid chat ID.');
  const token = decrypt(b.token);
  const o: Dict = { chat_id: chatId, text: String(html).slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true };
  if (topicId) o.message_thread_id = Number(topicId);
  await callApi(token, 'sendMessage', o);
}
export { init, api, status, sendText, sendTo, reportLink as link };
