// email.ts — e-mail a report on a schedule, or after each refresh (15.12.2026).
//
// Set up per report (Schedule tab → «Email this report»), by people who can edit the report. Each subscription:
//   recipients  people (email) and groups with a member list — ONLY people who can view the report receive it; the
//               others are skipped and the log says so (a report never leaves the people it is shared with)
//   when        after every successful refresh (once per period) · daily / weekdays / weekly / monthly at a time
//   content     link · link + data as Excel · link + the report file (.html, opens offline)
// Row-level security: a report with RLS is always sent as a LINK only — the file holds every row, the link opens each
// person's own rows after sign-in.
//
// Mail goes through the customer's own SMTP server (.env): DIXI_SMTP_HOST, DIXI_SMTP_PORT (587), DIXI_SMTP_USER,
// DIXI_SMTP_PASS, DIXI_SMTP_FROM («Dixi <reports@company.com>»), DIXI_SMTP_SECURE (default: implicit TLS on 465,
// STARTTLS when the server offers it otherwise). The SMTP client below is ~120 lines of plain Node: no npm package.
// One message per recipient (nobody sees the other addresses). Schedules run on the installation's clock (tz.js).

import type { Dict, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import brandmark = require('../system/brandmark.js');   // «Powered by Dixi» line and the attached report's badge
import branding = require('../system/branding.js');     // the brand colour for the button
import path = require('node:path');
import ledger = require('../lib/ledger.js');
import net = require('node:net');
import tls = require('node:tls');
import os = require('node:os');
import crypto = require('node:crypto');
import { readBody, jsonTo, mail } from '../lib/http-util.js';

let ctx: any = null;   // { DATA, isAdmin, isGuest, canEdit, canView, members, rlsOn, filePath, periodOf, codeOf, titleOf, exists, publicUrl, workbook }
import TZ = require('../lib/tz.js');
const MAX_ATTACH = 15 * 1048576;      // most mail servers refuse messages over ~20–25 MB (base64 adds a third)
const MAX_TO = 100;
let book = { jobs: [] as any[] };
const sending = new Set<any>();

const bookFile = () => path.join(ctx.DATA, 'email.json');
function loadBook() { book = ledger.load(bookFile()); if (!book || !Array.isArray(book.jobs)) book = { jobs: [] as any[] }; }
function saveBook() { ledger.save(bookFile(), JSON.stringify(book, null, 1), { mode: 0o600, undo: loadBook }); }
function appendLog(o: Dict) { try { fs.appendFileSync(path.join(ctx.DATA, 'email-log.jsonl'), JSON.stringify(Object.assign({ at: new Date().toISOString() }, o)) + '\n', { mode: 0o600 }); } catch (e) { /* best effort */ } }

// ── SMTP ─────────────────────────────────────────────────────────────────────────────────────────
function mailConfig() {
  const e = process.env;
  if (!e.DIXI_SMTP_HOST || !e.DIXI_SMTP_FROM) return null;
  const port = Number(e.DIXI_SMTP_PORT) || 587;
  return { host: e.DIXI_SMTP_HOST, port, user: e.DIXI_SMTP_USER || '', pass: e.DIXI_SMTP_PASS || '', from: e.DIXI_SMTP_FROM,
    secure: e.DIXI_SMTP_SECURE ? e.DIXI_SMTP_SECURE === '1' || e.DIXI_SMTP_SECURE === 'true' : port === 465,
    rejectUnauthorized: e.DIXI_SMTP_TLS_VERIFY !== '0' };
}
const addressOf = (s: any) => { const m = /<([^>]+)>/.exec(String(s)); return (m ? m[1] : String(s)).trim(); };
/** Send one raw message. Resolves when the server accepted it; rejects with the server's answer otherwise. */
function smtp(c: Dict, to: any, raw: string) {
  return new Promise<void>((resolve, reject) => {
    let sock: any = null, buf = '', waiter: any = null, done = false;
    const timer = setTimeout(() => finish(new Error('The mail server did not respond within 60 seconds.')), 60000);
    const finish = (err?: any) => { if (done) return; done = true; clearTimeout(timer); try { sock.destroy(); } catch (e) { /* ignore */ } err ? reject(err) : resolve(); };
    const onData = (s: any) => {
      s.on('data', (d: Buffer) => {
        buf += d.toString('utf8');
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
          if (!waiter) continue;
          waiter.lines.push(line);
          if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) { const w = waiter; waiter = null; w.done(Number(line.slice(0, 3)), w.lines); }
        }
      });
      s.on('error', (e: Dict) => finish(new Error(`Mail server: ${e.message}`)));
      s.on('close', () => finish(new Error('The mail server closed the connection.')));
    };
    const exchange = (send: string | null, ok: any) => new Promise<any>((res, rej) => {
      waiter = { lines: [] as any[], done: (code: any, lines: any[]) => (ok.includes(code) ? res(lines) : rej(new Error(`Mail server: ${lines.join(' ').slice(0, 300)}`))) };
      if (send !== null) sock.write(send + '\r\n');
    });
    const may = os.hostname().replace(/[^A-Za-z0-9.-]/g, '') || 'dixi';
    const run = async () => {
      await exchange(null, [220]);
      let cap = await exchange(`EHLO ${may}`, [250]);
      if (!c.secure && cap.some((l: string) => /STARTTLS/i.test(l))) {
        await exchange('STARTTLS', [220]);
        sock.removeAllListeners('data'); sock.removeAllListeners('error'); sock.removeAllListeners('close');
        sock = tls.connect({ socket: sock, servername: c.host, rejectUnauthorized: c.rejectUnauthorized });
        onData(sock);
        await new Promise<void>((r, j) => { sock.once('secureConnect', r); sock.once('error', j); });
        cap = await exchange(`EHLO ${may}`, [250]);
      }
      if (c.user) {
        const auth = cap.join(' ').toUpperCase();
        if (/AUTH[^\n]*PLAIN/.test(auth)) await exchange('AUTH PLAIN ' + Buffer.from(`\0${c.user}\0${c.pass}`).toString('base64'), [235]);
        else { await exchange('AUTH LOGIN', [334]); await exchange(Buffer.from(c.user).toString('base64'), [334]); await exchange(Buffer.from(c.pass).toString('base64'), [235]); }
      }
      await exchange(`MAIL FROM:<${addressOf(c.from)}>`, [250]);
      await exchange(`RCPT TO:<${to}>`, [250, 251]);
      await exchange('DATA', [354]);
      const body = raw.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');           // dot-stuffing
      await exchange(body + '\r\n.', [250]);
      sock.write('QUIT\r\n');
      finish();
    };
    try {
      sock = c.secure ? tls.connect({ host: c.host, port: c.port, servername: c.host, rejectUnauthorized: c.rejectUnauthorized }) : net.connect(c.port, c.host);
    } catch (e) { return finish(e); }
    onData(sock);
    run().catch(finish);
  });
}
const b64 = (s: any) => Buffer.from(s, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
const encodeSubject = (s: any) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;
function mailText({ from, to, subject, text, html, attachments }: Dict) {
  const boundary = 'dixi-' + crypto.randomBytes(12).toString('hex'), altBoundary = boundary + '-alt';
  const id = `<${crypto.randomBytes(12).toString('hex')}@${(addressOf(from).split('@')[1] || 'dixi')}>`;
  const h = [`From: ${from}`, `To: ${to}`, `Subject: ${encodeSubject(subject)}`, `Date: ${new Date().toUTCString()}`, `Message-ID: ${id}`,
    'MIME-Version: 1.0', 'Auto-Submitted: auto-generated', `Content-Type: multipart/mixed; boundary="${boundary}"`, ''];
  const p = [`--${boundary}`, `Content-Type: multipart/alternative; boundary="${altBoundary}"`, '',
    `--${altBoundary}`, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(text),
    `--${altBoundary}`, 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(html), `--${altBoundary}--`];
  for (const a of attachments || []) {
    p.push(`--${boundary}`, `Content-Type: ${a.type}; name="${a.ascii}"`, 'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${a.ascii}"; filename*=UTF-8''${encodeURIComponent(a.name)}`, '',
      a.data.toString('base64').replace(/.{76}/g, '$&\r\n'));
  }
  p.push(`--${boundary}--`, '');
  return h.join('\r\n') + '\r\n' + p.join('\r\n');
}

/** A short message from Dixi itself (an access request, its answer), one mail per person. Without SMTP nothing happens: whoever
 *  calls this also shows it on a page. message = { subject, lines, button, path }; path = the address after the public one. */
async function notify(to: any[], message: Dict) {
  const c = mailConfig(), base = ctx.publicUrl(), lines = message.lines.filter(Boolean), colour = branding.color() || '#344fa2';
  if (!c) return;
  const text = lines.concat(base ? [`${message.button}: ${base}${message.path}`] : [], ['', brandmark.emailText()]).join('\n');
  const html = '<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#1b2030;max-width:560px">' + lines.map((l: any) => `<p>${escH(l)}</p>`).join('')
    + (base ? `<p><a href="${escH(base + message.path)}" style="display:inline-block;background:${colour};color:${branding.ink(colour)};text-decoration:none;padding:10px 16px;border-radius:8px">${escH(message.button)}</a></p>` : '')
    + brandmark.emailHtml() + '</div>';
  const subject = message.subject.replace(/[\r\n]+/g, ' ').slice(0, 200);
  for (const one of [...new Set(to.map(mail))].filter((e) => /^[^\s@<>]+@[^\s@<>]+$/.test(e)).slice(0, 20)) {
    let error = ''; try { await smtp(c, one, mailText({ from: c.from, to: one, subject, text, html, attachments: [] as any[] })); } catch (e) { error = e.message; }
    appendLog({ kind: 'notice', to: one, subject, ok: !error, error });
  }
}

// ── schedule ─────────────────────────────────────────────────────────────────────────────────────
const localDate = (ms: number) => new Date(TZ.toLocal(ms));
const isoDayOf = (d: Date) => d.toISOString().slice(0, 10);
function runsOn(j: Dict, d: Date) {
  const weekday = d.getUTCDay();
  if (j.repeat === 'weekdays') return weekday >= 1 && weekday <= 5;
  if (j.repeat === 'weekly') return (j.weekdays || []).includes(weekday);
  if (j.repeat === 'monthly') { const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); return d.getUTCDate() === Math.min(Number(j.monthDay) || 1, lastDay); }
  return j.repeat === 'daily';
}
function slotsOfToday(j: any, now: number) {
  const d = localDate(now);
  if (!runsOn(j, d)) return 0;
  const [h, m] = String(j.time || '08:00').split(':').map(Number);
  return TZ.toUtc(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m));
}
function nextTime(j: Dict) {
  if (!j.enabled || j.repeat === 'refresh') return 0;
  const now = Date.now();
  for (let i = 0; i < 40; i++) {
    const t = slotsOfToday(j, now + i * 86400000);
    if (t && t > now - 1 && (i > 0 || j.lastKey !== isoDayOf(localDate(t)))) return t;
  }
  return 0;
}

// ── sending ──────────────────────────────────────────────────────────────────────────────────────
const mayGet = (e: string, report: string) => !ctx.emailOk || ctx.emailOk(e) || (ctx.knownTo && ctx.knownTo(report, e));
/** People who receive a job now: expand groups, keep only people who can view the report. */
function recipientsOf(j: Dict) {
  const ai = new Set<any>();
  for (const g of j.to || []) {
    if (g.kieu === 'nhom') (ctx.members(g.id) || []).forEach((e: any) => ai.add(mail(e)));
    else ai.add(mail(g.id));
  }
  const ok: any = [], skipped: any[] = [];
  // «Everyone» on a report means everyone here: an address outside the allowed domains gets mail only when the report was shared with it by name.
  for (const e of ai) (e && ctx.canView({ email: e }, j.report) && mayGet(e, j.report) ? ok : skipped).push(e);
  return { ok: ok.slice(0, MAX_TO), bo: skipped };
}
const escH = (s: string | null) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Dict<string>)[c]);
async function send(j: any, reason: string, onlyTo?: string | undefined) {
  const c = mailConfig();
  if (!c) return { ok: false, error: 'Email is not set up on this server. An admin must set DIXI_SMTP_HOST and DIXI_SMTP_FROM in .env.' };
  if (sending.has(j.id)) return { ok: false, error: 'A send is already in progress.' };
  if (!ctx.exists(j.report)) return { ok: false, error: 'The report no longer exists.' };
  // Whoever set this up may have left, or lost the right to change the report: then it stops until somebody with that right saves it again.
  if (!onlyTo && j.by && !ctx.canEdit({ email: j.by }, j.report)) return recordResult(j, { ok: false, error: `${j.by} set this up and can no longer edit the report. Open the schedule and save it again.` }, reason, Date.now());
  sending.add(j.id);
  const t0 = Date.now();
  try {
    const recipients = onlyTo ? { ok: [onlyTo], bo: [] as any[] } : recipientsOf(j);
    if (!recipients.ok.length) return recordResult(j, { ok: false, error: 'No recipient can view this report.', skipped: recipients.bo }, reason, t0);
    const code = ctx.codeOf(j.report) || j.report, title = ctx.titleOf(j.report) || j.report, period = ctx.periodOf(j.report) || '';
    const publicBase = ctx.publicUrl();
    const link = publicBase ? `${publicBase}r/${encodeURIComponent(j.report)}${period && ctx.isSnap(j.report) ? '?period=' + encodeURIComponent(period) : ''}` : '';
    const rls = ctx.rlsOn(j.report);
    const attached: any[] = [];
    let note = '';
    const f = ctx.filePath(j.report);
    const safeName = `${code} ${title}${period ? ' ' + period : ''}`.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 100);
    const ascii = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^\x20-\x7e]/g, '_');
    if (rls && j.content !== 'link') note = 'This report uses row-level security and is sent as a link only.';
    else if (j.content === 'xlsx' && f) {
      try {
        const wb = ctx.workbook(f);
        if (!wb) note = 'This report has no data table to attach.';
        else if (wb.buf.length > MAX_ATTACH) note = 'The data is too large to attach. Open the report to view it.';
        else attached.push({ name: safeName + '.xlsx', ascii: ascii(safeName) + '.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: wb.buf });
      } catch (e) { note = 'The data could not be attached: ' + e.message; }
    } else if (j.content === 'html' && f) {
      const st = fs.statSync(f);
      if (st.size > MAX_ATTACH) note = 'The report file is too large to attach. Open the report online.';
      else attached.push({ name: safeName + '.html', ascii: ascii(safeName) + '.html', type: 'text/html', data: brandmark.withTail(fs.readFileSync(f)) });
    }
    if (!link && !attached.length) return recordResult(j, { ok: false, error: 'The email has no attachment and no link. Set DIXI_PUBLIC_URL or DIXI_DOMAIN to include a link.' }, reason, t0);
    const periodText = period.replace(/T(\d{2})(\d{2})$/, ' $1:$2');      // «2026-12-19 10:00» for a run of that hour
    const subject = `${code} · ${title}${period ? ' — ' + periodText : ''}`;
    const text = [title, period ? `Period: ${periodText}` : '', j.note || '', link ? `Open the report: ${link}` : '', note, '', brandmark.emailText()].filter((x) => x !== '').join('\n');
    const knut = branding.color() || '#344fa2';   // the button in the brand colour (Settings → Branding)
    const html = `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#1b2030;max-width:560px">`
      + `<p style="margin:0;color:#5c6579;font-size:12px">${escH(code)}</p><h2 style="margin:2px 0 6px;font-size:20px">${escH(title)}</h2>`
      + (period ? `<p style="margin:0 0 12px;color:#5c6579">Period: <b>${escH(periodText)}</b></p>` : '')
      + (j.note ? `<p>${escH(j.note)}</p>` : '')
      + (link ? `<p><a href="${escH(link)}" style="display:inline-block;background:${knut};color:${branding.ink(knut)};text-decoration:none;padding:10px 16px;border-radius:8px">Open the report</a></p>` : '')
      + (attached.length ? `<p style="color:#5c6579">Attached: ${attached.map((a) => escH(a.name)).join(', ')}</p>` : '')
      + (note ? `<p style="color:#5c6579">${escH(note)}</p>` : '')
      + brandmark.emailHtml() + '</div>';
    const failures: any[] = [];
    for (const to of recipients.ok) {
      try { await smtp(c, to, mailText({ from: c.from, to, subject, text, html, attachments: attached })); }
      catch (e) { failures.push(`${to}: ${e.message}`); }
    }
    return recordResult(j, { ok: !failures.length, sent: recipients.ok.length - failures.length, skipped: recipients.bo, attached: attached.map((a) => a.name.split('.').pop()), error: failures.slice(0, 3).join(' · ') }, reason, t0);
  } catch (e) {
    return recordResult(j, { ok: false, error: String(e.message || e).slice(0, 400) }, reason, t0);
  } finally { sending.delete(j.id); }
}
function recordResult(j: Dict, result: Dict, reason: string, t0: number) {
  appendLog(Object.assign({ job: j.id, report: j.report, why: reason, ms: Date.now() - t0 }, result));
  const existing = book.jobs.find((x) => x.id === j.id);
  if (existing && reason !== 'test') { existing.last = { at: Date.now(), ok: !!result.ok, sent: result.sent || 0, skipped: (result.skipped || []).length, error: result.error || '' }; saveBook(); }
  return result;
}

/** Called by the engine after a successful refresh of a report: «after every refresh» jobs send once per period. */
function afterBuild(id: string) {
  const period = ctx.periodOf(id) || '';
  for (const j of book.jobs) {
    if (j.report !== id || !j.enabled || j.repeat !== 'refresh' || j.lastPeriod === period) continue;
    j.lastPeriod = period; saveBook();
    send(j, 'after refresh').catch(() => {});
  }
}
function tick() {
  const now = Date.now();
  for (const j of book.jobs) {
    if (!j.enabled || j.repeat === 'refresh') continue;
    const t = slotsOfToday(j, now);
    if (!t || now < t || now - t > 6 * 3600000) continue;                 // due today, and not more than 6 h late
    const key = isoDayOf(localDate(t));
    if (j.lastKey === key || (j.armedAt && t < j.armedAt)) continue;     // sent today / time passed before it was set up
    j.lastKey = key; saveBook();
    send(j, 'schedule').catch(() => {});
  }
}

function init(c: any) {
  ctx = c; loadBook();
  setInterval(tick, 30000).unref();
}

// ── API ──────────────────────────────────────────────────────────────────────────────────────────
function publicView(j: Dict) { return { id: j.id, report: j.report, to: j.to, repeat: j.repeat, time: j.time, weekdays: j.weekdays, monthDay: j.monthDay,
  content: j.content, note: j.note, enabled: j.enabled, by: j.by, at: j.at, last: j.last || null, next: nextTime(j) || null }; }
function prepare(b: Dict, user: User) {
  const report = String(b.report || '');
  if (!ctx.exists(report)) return 'No such report.';
  const to: any[] = [];
  const groupIds = new Set<any>((ctx.groups() || []).map((g: Dict) => g.id));
  for (const g of (Array.isArray(b.to) ? b.to : []).slice(0, MAX_TO)) {
    if (g && g.kieu === 'nhom') { if (groupIds.has(String(g.id))) to.push({ kieu: 'nhom', id: String(g.id) }); else return `No such group: ${String(g.id).slice(0, 40)}`; }
    else { const e = mail(g && g.id); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return `Not an email address: ${String(g && g.id).slice(0, 60)}`; if (!mayGet(e, report)) return `${e} is outside the email domains allowed here. Share the report with this address first.`; to.push({ kieu: 'nguoi', id: e }); }
  }
  if (!to.length) return 'Add at least one recipient.';
  const repeat = ['refresh', 'daily', 'weekdays', 'weekly', 'monthly'].includes(b.repeat) ? b.repeat : 'refresh';
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.time || '')) ? b.time : '08:00';
  const weekdays = [...new Set((Array.isArray(b.weekdays) ? b.weekdays : []).map(Number).filter((n: number) => n >= 0 && n <= 6))];
  if (repeat === 'weekly' && !weekdays.length) return 'Select at least one weekday.';
  return { report, to, repeat, time, weekdays, monthDay: Math.min(31, Math.max(1, Number(b.monthDay) || 1)),
    content: ['link', 'xlsx', 'html'].includes(b.content) ? b.content : 'link', note: String(b.note || '').trim().slice(0, 500), enabled: b.enabled !== false, by: mail(user.email) };
}
function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  if (req.method === 'GET' && p === '/_email.client.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'email.client.js')));
    return true;
  }
  if (!p.startsWith('/_email/')) return false;
  const json = jsonTo(res);
  if (!user || !user.email || (ctx.isGuest && ctx.isGuest(user))) { json(403, { error: 'Sign-in required.' }); return true; }
  if (req.method === 'GET' && p === '/_email/jobs') {
    const id = String(url.searchParams.get('report') || '');
    if (!ctx.canEdit(user, id)) { json(403, { error: 'You need edit access on this report.' }); return true; }
    json(200, { ready: !!mailConfig(), from: mailConfig() ? mailConfig()!.from : '', jobs: book.jobs.filter((j) => j.report === id).map(publicView), groups: ctx.groups() || [], tz: TZ.off(Date.now()) / 60000 });
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  readBody(req, 100000).then(async (b) => {
    if (!b) return json(400, { error: 'Invalid JSON.' });
    if (p === '/_email/test') {
      if (!ctx.isAdmin(user)) return json(403, { error: 'Admins only.' });
      const c = mailConfig();
      if (!c) return json(422, { error: 'Email is not set up. Set DIXI_SMTP_HOST and DIXI_SMTP_FROM in .env.' });
      const to = mail(b.to || user.email);
      try {
        await smtp(c, to, mailText({ from: c.from, to, subject: 'Dixi test email', text: 'Email delivery from Dixi is set up correctly.', html: '<p>Email delivery from Dixi is set up correctly.</p>', attachments: [] as any[] }));
        return json(200, { ok: true, message: `Sent to ${to}.` });
      } catch (e) { return json(200, { ok: false, error: e.message }); }
    }
    const existing = b.id ? book.jobs.find((j) => j.id === String(b.id)) : null;
    const reportId = existing ? existing.report : String(b.report || '');
    if (!ctx.canEdit(user, reportId)) return json(403, { error: 'You need edit access on this report.' });
    if (p === '/_email/job') {
      const r = prepare(Object.assign({}, b, { report: reportId }), user);
      if (typeof r === 'string') return json(400, { error: r });
      if (existing) Object.assign(existing, r, { armedAt: Date.now(), updatedAt: Date.now() });
      else book.jobs.push(Object.assign({ id: crypto.randomBytes(6).toString('hex'), at: Date.now(), armedAt: Date.now(), lastPeriod: ctx.periodOf(reportId) || '' }, r));
      saveBook();
      return json(200, { ok: true });
    }
    if (!existing) return json(404, { error: 'Not found.' });
    if (p === '/_email/job/delete') { book.jobs = book.jobs.filter((j) => j !== existing); saveBook(); return json(200, { ok: true }); }
    if (p === '/_email/job/toggle') { existing.enabled = !existing.enabled; existing.armedAt = Date.now(); saveBook(); return json(200, { ok: true, enabled: existing.enabled }); }
    if (p === '/_email/job/send') {
      const result = await send(existing, b.toMe ? 'test' : 'send now by ' + mail(user.email), b.toMe ? mail(user.email) : '');
      return json(200, result);
    }
    json(404, { error: 'not found' });
  }).catch((e) => json(500, { error: String((e && e.message) || e) }));
  return true;
}

export = { init, api, notify, afterBuild, countOf: (id: string) => book.jobs.filter((j) => j.report === id).length, status: () => ({ configured: !!mailConfig() }), _mailText: mailText, _smtp: smtp };
