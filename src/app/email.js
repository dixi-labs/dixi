// email.js — e-mail a report on a schedule, or after each refresh (15.12.2026).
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
'use strict';
const fs = require('fs');
const brandmark = require('./brandmark.js');   // «Powered by Dixi» line and the attached report's badge
const branding = require('./branding.js');     // the brand colour for the button
const path = require('path');
const net = require('net');
const tls = require('tls');
const os = require('os');
const crypto = require('crypto');

let ctx = null;   // { DATA, isAdmin, isGuest, canEdit, canView, members, rlsOn, filePath, periodOf, codeOf, titleOf, exists, publicUrl, workbook }
const TZ = require('./tz.js');
const MAX_ATTACH = 15 * 1048576;      // most mail servers refuse messages over ~20–25 MB (base64 adds a third)
const MAX_TO = 100;
let so = { jobs: [] };
const dangGui = new Set();

const mail = (x) => String(x || '').trim().toLowerCase();
const tep = () => path.join(ctx.DATA, 'email.json');
function doc() { try { so = JSON.parse(fs.readFileSync(tep(), 'utf8')); if (!Array.isArray(so.jobs)) so = { jobs: [] }; } catch (e) { so = { jobs: [] }; } }
function ghi() { fs.mkdirSync(ctx.DATA, { recursive: true }); fs.writeFileSync(tep() + '.tmp', JSON.stringify(so, null, 1), { mode: 0o600 }); fs.renameSync(tep() + '.tmp', tep()); }
function nhatKy(o) { try { fs.appendFileSync(path.join(ctx.DATA, 'email-log.jsonl'), JSON.stringify(Object.assign({ at: new Date().toISOString() }, o)) + '\n', { mode: 0o600 }); } catch (e) { /* best effort */ } }

// ── SMTP ─────────────────────────────────────────────────────────────────────────────────────────
function cauHinh() {
  const e = process.env;
  if (!e.DIXI_SMTP_HOST || !e.DIXI_SMTP_FROM) return null;
  const port = Number(e.DIXI_SMTP_PORT) || 587;
  return { host: e.DIXI_SMTP_HOST, port, user: e.DIXI_SMTP_USER || '', pass: e.DIXI_SMTP_PASS || '', from: e.DIXI_SMTP_FROM,
    secure: e.DIXI_SMTP_SECURE ? e.DIXI_SMTP_SECURE === '1' || e.DIXI_SMTP_SECURE === 'true' : port === 465,
    rejectUnauthorized: e.DIXI_SMTP_TLS_VERIFY !== '0' };
}
const diaChi = (s) => { const m = /<([^>]+)>/.exec(String(s)); return (m ? m[1] : String(s)).trim(); };
/** Send one raw message. Resolves when the server accepted it; rejects with the server's answer otherwise. */
/** @returns {Promise<void>} */
function smtp(c, to, raw) {
  return new Promise((resolve, reject) => {
    let sock = null, buf = '', cho = null, xong = false;
    const het = setTimeout(() => thoi(new Error('The mail server did not respond within 60 seconds.')), 60000);
    const thoi = (err) => { if (xong) return; xong = true; clearTimeout(het); try { sock.destroy(); } catch (e) { /* ignore */ } err ? reject(err) : resolve(); };
    const nghe = (s) => {
      s.on('data', (d) => {
        buf += d.toString('utf8');
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const dong = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
          if (!cho) continue;
          cho.lines.push(dong);
          if (/^\d{3} /.test(dong) || /^\d{3}$/.test(dong)) { const w = cho; cho = null; w.done(Number(dong.slice(0, 3)), w.lines); }
        }
      });
      s.on('error', (e) => thoi(new Error(`Mail server: ${e.message}`)));
      s.on('close', () => thoi(new Error('The mail server closed the connection.')));
    };
    const doi = (gui, ok) => new Promise((res, rej) => {
      cho = { lines: [], done: (code, lines) => (ok.includes(code) ? res(lines) : rej(new Error(`Mail server: ${lines.join(' ').slice(0, 300)}`))) };
      if (gui !== null) sock.write(gui + '\r\n');
    });
    const may = os.hostname().replace(/[^A-Za-z0-9.-]/g, '') || 'dixi';
    const chay = async () => {
      await doi(null, [220]);
      let cap = await doi(`EHLO ${may}`, [250]);
      if (!c.secure && cap.some((l) => /STARTTLS/i.test(l))) {
        await doi('STARTTLS', [220]);
        sock.removeAllListeners('data'); sock.removeAllListeners('error'); sock.removeAllListeners('close');
        sock = tls.connect({ socket: sock, servername: c.host, rejectUnauthorized: c.rejectUnauthorized });
        nghe(sock);
        await new Promise((r, j) => { sock.once('secureConnect', r); sock.once('error', j); });
        cap = await doi(`EHLO ${may}`, [250]);
      }
      if (c.user) {
        const auth = cap.join(' ').toUpperCase();
        if (/AUTH[^\n]*PLAIN/.test(auth)) await doi('AUTH PLAIN ' + Buffer.from(`\0${c.user}\0${c.pass}`).toString('base64'), [235]);
        else { await doi('AUTH LOGIN', [334]); await doi(Buffer.from(c.user).toString('base64'), [334]); await doi(Buffer.from(c.pass).toString('base64'), [235]); }
      }
      await doi(`MAIL FROM:<${diaChi(c.from)}>`, [250]);
      await doi(`RCPT TO:<${to}>`, [250, 251]);
      await doi('DATA', [354]);
      const body = raw.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');           // dot-stuffing
      await doi(body + '\r\n.', [250]);
      sock.write('QUIT\r\n');
      thoi();
    };
    try {
      sock = c.secure ? tls.connect({ host: c.host, port: c.port, servername: c.host, rejectUnauthorized: c.rejectUnauthorized }) : net.connect(c.port, c.host);
    } catch (e) { return thoi(e); }
    nghe(sock);
    chay().catch(thoi);
  });
}
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
const tieuDe = (s) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;
function thu({ from, to, subject, text, html, attachments }) {
  const ranh = 'dixi-' + crypto.randomBytes(12).toString('hex'), ranh2 = ranh + '-alt';
  const id = `<${crypto.randomBytes(12).toString('hex')}@${(diaChi(from).split('@')[1] || 'dixi')}>`;
  const h = [`From: ${from}`, `To: ${to}`, `Subject: ${tieuDe(subject)}`, `Date: ${new Date().toUTCString()}`, `Message-ID: ${id}`,
    'MIME-Version: 1.0', 'Auto-Submitted: auto-generated', `Content-Type: multipart/mixed; boundary="${ranh}"`, ''];
  const p = [`--${ranh}`, `Content-Type: multipart/alternative; boundary="${ranh2}"`, '',
    `--${ranh2}`, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(text),
    `--${ranh2}`, 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(html), `--${ranh2}--`];
  for (const a of attachments || []) {
    p.push(`--${ranh}`, `Content-Type: ${a.type}; name="${a.ascii}"`, 'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${a.ascii}"; filename*=UTF-8''${encodeURIComponent(a.name)}`, '',
      a.data.toString('base64').replace(/.{76}/g, '$&\r\n'));
  }
  p.push(`--${ranh}--`, '');
  return h.join('\r\n') + '\r\n' + p.join('\r\n');
}

// ── schedule ─────────────────────────────────────────────────────────────────────────────────────
const gioDP = (ms) => new Date(TZ.toLocal(ms));
const ngay = (d) => d.toISOString().slice(0, 10);
function dungNgay(j, d) {
  const thu_ = d.getUTCDay();
  if (j.repeat === 'weekdays') return thu_ >= 1 && thu_ <= 5;
  if (j.repeat === 'weekly') return (j.weekdays || []).includes(thu_);
  if (j.repeat === 'monthly') { const cuoi = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); return d.getUTCDate() === Math.min(Number(j.monthDay) || 1, cuoi); }
  return j.repeat === 'daily';
}
function mocHomNay(j, now) {
  const d = gioDP(now);
  if (!dungNgay(j, d)) return 0;
  const [h, m] = String(j.time || '08:00').split(':').map(Number);
  return TZ.toUtc(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m));
}
function lanToi(j) {
  if (!j.enabled || j.repeat === 'refresh') return 0;
  const now = Date.now();
  for (let i = 0; i < 40; i++) {
    const t = mocHomNay(j, now + i * 86400000);
    if (t && t > now - 1 && (i > 0 || j.lastKey !== ngay(gioDP(t)))) return t;
  }
  return 0;
}

// ── sending ──────────────────────────────────────────────────────────────────────────────────────
/** People who receive a job now: expand groups, keep only people who can view the report. */
function nguoiNhan(j) {
  const ai = new Set();
  for (const g of j.to || []) {
    if (g.kieu === 'nhom') (ctx.members(g.id) || []).forEach((e) => ai.add(mail(e)));
    else ai.add(mail(g.id));
  }
  const ok = [], bo = [];
  for (const e of ai) (e && ctx.canView({ email: e }, j.report) ? ok : bo).push(e);
  return { ok: ok.slice(0, MAX_TO), bo };
}
const escH = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function gui(j, lyDo, chiToi) {
  const c = cauHinh();
  if (!c) return { ok: false, error: 'Email is not set up on this server. An admin must set DIXI_SMTP_HOST and DIXI_SMTP_FROM in .env.' };
  if (dangGui.has(j.id)) return { ok: false, error: 'A send is already in progress.' };
  if (!ctx.exists(j.report)) return { ok: false, error: 'The report no longer exists.' };
  dangGui.add(j.id);
  const t0 = Date.now();
  try {
    const nn = chiToi ? { ok: [chiToi], bo: [] } : nguoiNhan(j);
    if (!nn.ok.length) return ketQua(j, { ok: false, error: 'No recipient can view this report.', skipped: nn.bo }, lyDo, t0);
    const ma = ctx.codeOf(j.report) || j.report, ten = ctx.titleOf(j.report) || j.report, ky = ctx.periodOf(j.report) || '';
    const goc = ctx.publicUrl();
    const link = goc ? `${goc}r/${encodeURIComponent(j.report)}${ky ? '?period=' + encodeURIComponent(ky) : ''}` : '';
    const rls = ctx.rlsOn(j.report);
    const kem = [];
    let ghiChu = '';
    const f = ctx.filePath(j.report);
    const ten_ = `${ma} ${ten}${ky ? ' ' + ky : ''}`.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 100);
    const ascii = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^\x20-\x7e]/g, '_');
    if (rls && j.content !== 'link') ghiChu = 'This report uses row-level security and is sent as a link only.';
    else if (j.content === 'xlsx' && f) {
      try {
        const wb = ctx.workbook(f);
        if (!wb) ghiChu = 'This report has no data table to attach.';
        else if (wb.buf.length > MAX_ATTACH) ghiChu = 'The data is too large to attach. Open the report to view it.';
        else kem.push({ name: ten_ + '.xlsx', ascii: ascii(ten_) + '.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: wb.buf });
      } catch (e) { ghiChu = 'The data could not be attached: ' + e.message; }
    } else if (j.content === 'html' && f) {
      const st = fs.statSync(f);
      if (st.size > MAX_ATTACH) ghiChu = 'The report file is too large to attach. Open the report online.';
      else kem.push({ name: ten_ + '.html', ascii: ascii(ten_) + '.html', type: 'text/html', data: brandmark.withTail(fs.readFileSync(f)) });
    }
    if (!link && !kem.length) return ketQua(j, { ok: false, error: 'The email has no attachment and no link. Set DIXI_PUBLIC_URL or DIXI_DOMAIN to include a link.' }, lyDo, t0);
    const kyDep = ky.replace(/T(\d{2})(\d{2})$/, ' $1:$2');      // «2026-12-19 10:00» for a run of that hour
    const subject = `${ma} · ${ten}${ky ? ' — ' + kyDep : ''}`;
    const text = [ten, ky ? `Period: ${kyDep}` : '', j.note || '', link ? `Open the report: ${link}` : '', ghiChu, '', brandmark.emailText()].filter((x) => x !== '').join('\n');
    const knut = branding.color() || '#344fa2';   // the button in the brand colour (Settings → Branding)
    const html = `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#1b2030;max-width:560px">`
      + `<p style="margin:0;color:#667085;font-size:12px">${escH(ma)}</p><h2 style="margin:2px 0 6px;font-size:20px">${escH(ten)}</h2>`
      + (ky ? `<p style="margin:0 0 12px;color:#667085">Period: <b>${escH(kyDep)}</b></p>` : '')
      + (j.note ? `<p>${escH(j.note)}</p>` : '')
      + (link ? `<p><a href="${escH(link)}" style="display:inline-block;background:${knut};color:${branding.ink(knut)};text-decoration:none;padding:10px 16px;border-radius:8px">Open the report</a></p>` : '')
      + (kem.length ? `<p style="color:#667085">Attached: ${kem.map((a) => escH(a.name)).join(', ')}</p>` : '')
      + (ghiChu ? `<p style="color:#667085">${escH(ghiChu)}</p>` : '')
      + brandmark.emailHtml() + '</div>';
    const loi = [];
    for (const to of nn.ok) {
      try { await smtp(c, to, thu({ from: c.from, to, subject, text, html, attachments: kem })); }
      catch (e) { loi.push(`${to}: ${e.message}`); }
    }
    return ketQua(j, { ok: !loi.length, sent: nn.ok.length - loi.length, skipped: nn.bo, attached: kem.map((a) => a.name.split('.').pop()), error: loi.slice(0, 3).join(' · ') }, lyDo, t0);
  } catch (e) {
    return ketQua(j, { ok: false, error: String(e.message || e).slice(0, 400) }, lyDo, t0);
  } finally { dangGui.delete(j.id); }
}
function ketQua(j, kq, lyDo, t0) {
  nhatKy(Object.assign({ job: j.id, report: j.report, why: lyDo, ms: Date.now() - t0 }, kq));
  const cu = so.jobs.find((x) => x.id === j.id);
  if (cu && lyDo !== 'test') { cu.last = { at: Date.now(), ok: !!kq.ok, sent: kq.sent || 0, skipped: (kq.skipped || []).length, error: kq.error || '' }; ghi(); }
  return kq;
}

/** Called by the engine after a successful refresh of a report: «after every refresh» jobs send once per period. */
function sauKhiDung(id) {
  const ky = ctx.periodOf(id) || '';
  for (const j of so.jobs) {
    if (j.report !== id || !j.enabled || j.repeat !== 'refresh' || j.lastPeriod === ky) continue;
    j.lastPeriod = ky; ghi();
    gui(j, 'after refresh').catch(() => {});
  }
}
function vong() {
  const now = Date.now();
  for (const j of so.jobs) {
    if (!j.enabled || j.repeat === 'refresh') continue;
    const t = mocHomNay(j, now);
    if (!t || now < t || now - t > 6 * 3600000) continue;                 // due today, and not more than 6 h late
    const key = ngay(gioDP(t));
    if (j.lastKey === key || (j.armedAt && t < j.armedAt)) continue;     // sent today / time passed before it was set up
    j.lastKey = key; ghi();
    gui(j, 'schedule').catch(() => {});
  }
}

function init(c) {
  ctx = c; doc();
  setInterval(vong, 30000).unref();
}

// ── API ──────────────────────────────────────────────────────────────────────────────────────────
function cong(j) { return { id: j.id, report: j.report, to: j.to, repeat: j.repeat, time: j.time, weekdays: j.weekdays, monthDay: j.monthDay,
  content: j.content, note: j.note, enabled: j.enabled, by: j.by, at: j.at, last: j.last || null, next: lanToi(j) || null }; }
function chuanBi(b, user) {
  const report = String(b.report || '');
  if (!ctx.exists(report)) return 'No such report.';
  const to = [];
  const nhom = new Set((ctx.groups() || []).map((g) => g.id));
  for (const g of (Array.isArray(b.to) ? b.to : []).slice(0, MAX_TO)) {
    if (g && g.kieu === 'nhom') { if (nhom.has(String(g.id))) to.push({ kieu: 'nhom', id: String(g.id) }); else return `No such group: ${String(g.id).slice(0, 40)}`; }
    else { const e = mail(g && g.id); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return `Not an email address: ${String(g && g.id).slice(0, 60)}`; to.push({ kieu: 'nguoi', id: e }); }
  }
  if (!to.length) return 'Add at least one recipient.';
  const repeat = ['refresh', 'daily', 'weekdays', 'weekly', 'monthly'].includes(b.repeat) ? b.repeat : 'refresh';
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.time || '')) ? b.time : '08:00';
  const weekdays = [...new Set((Array.isArray(b.weekdays) ? b.weekdays : []).map(Number).filter((n) => n >= 0 && n <= 6))];
  if (repeat === 'weekly' && !weekdays.length) return 'Select at least one weekday.';
  return { report, to, repeat, time, weekdays, monthDay: Math.min(31, Math.max(1, Number(b.monthDay) || 1)),
    content: ['link', 'xlsx', 'html'].includes(b.content) ? b.content : 'link', note: String(b.note || '').trim().slice(0, 500), enabled: b.enabled !== false, by: mail(user.email) };
}
function docBody(req, limit) {
  return new Promise((resolve) => {
    const ch = []; let n = 0;
    req.on('data', (x) => { n += x.length; if (n > limit) { req.destroy(); resolve(null); } else ch.push(x); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(ch).toString('utf8') || '{}')); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}
function api(req, res, url, user) {
  const p = url.pathname;
  if (req.method === 'GET' && p === '/_email.client.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'email.client.js')));
    return true;
  }
  if (!p.startsWith('/_email/')) return false;
  const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (!user || !user.email || (ctx.isGuest && ctx.isGuest(user))) { json(403, { error: 'Sign-in required.' }); return true; }
  if (req.method === 'GET' && p === '/_email/jobs') {
    const id = String(url.searchParams.get('report') || '');
    if (!ctx.canEdit(user, id)) { json(403, { error: 'You need edit access on this report.' }); return true; }
    json(200, { ready: !!cauHinh(), from: cauHinh() ? cauHinh().from : '', jobs: so.jobs.filter((j) => j.report === id).map(cong), groups: ctx.groups() || [], tz: TZ.off(Date.now()) / 60000 });
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  docBody(req, 100000).then(async (b) => {
    if (!b) return json(400, { error: 'Invalid JSON.' });
    if (p === '/_email/test') {
      if (!ctx.isAdmin(user)) return json(403, { error: 'Admins only.' });
      const c = cauHinh();
      if (!c) return json(422, { error: 'Email is not set up. Set DIXI_SMTP_HOST and DIXI_SMTP_FROM in .env.' });
      const to = mail(b.to || user.email);
      try {
        await smtp(c, to, thu({ from: c.from, to, subject: 'Dixi test email', text: 'Email delivery from Dixi is set up correctly.', html: '<p>Email delivery from Dixi is set up correctly.</p>', attachments: [] }));
        return json(200, { ok: true, message: `Sent to ${to}.` });
      } catch (e) { return json(200, { ok: false, error: e.message }); }
    }
    const cu = b.id ? so.jobs.find((j) => j.id === String(b.id)) : null;
    const reportId = cu ? cu.report : String(b.report || '');
    if (!ctx.canEdit(user, reportId)) return json(403, { error: 'You need edit access on this report.' });
    if (p === '/_email/job') {
      const r = chuanBi(Object.assign({}, b, { report: reportId }), user);
      if (typeof r === 'string') return json(400, { error: r });
      if (cu) Object.assign(cu, r, { armedAt: Date.now(), updatedAt: Date.now() });
      else so.jobs.push(Object.assign({ id: crypto.randomBytes(6).toString('hex'), at: Date.now(), armedAt: Date.now(), lastPeriod: ctx.periodOf(reportId) || '' }, r));
      ghi();
      return json(200, { ok: true });
    }
    if (!cu) return json(404, { error: 'Not found.' });
    if (p === '/_email/job/delete') { so.jobs = so.jobs.filter((j) => j !== cu); ghi(); return json(200, { ok: true }); }
    if (p === '/_email/job/toggle') { cu.enabled = !cu.enabled; cu.armedAt = Date.now(); ghi(); return json(200, { ok: true, enabled: cu.enabled }); }
    if (p === '/_email/job/send') {
      const kq = await gui(cu, b.toMe ? 'test' : 'send now by ' + mail(user.email), b.toMe ? mail(user.email) : '');
      return json(200, kq);
    }
    json(404, { error: 'not found' });
  }).catch((e) => json(500, { error: String((e && e.message) || e) }));
  return true;
}

module.exports = { init, api, sauKhiDung, status: () => ({ configured: !!cauHinh() }), _thu: thu, _smtp: smtp };
