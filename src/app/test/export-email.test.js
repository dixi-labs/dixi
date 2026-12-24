// Excel export and e-mail: the .xlsx written by exportx.js opens as a real workbook with the right values, and the
// SMTP client in email.js talks to a mail server (a tiny fake one in this test) with STARTTLS-less AUTH and attachments.
//
//   cd app && node --test "test/*.test.js"
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const exportx = require('../reports/exportx.js');
const email = require('../delivery/email.js');

/** Read one file out of a .zip buffer (central directory → local header → inflate). */
function unzip(buf, name) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let p = buf.readUInt32LE(end + 16);
  const n = buf.readUInt16LE(end + 10);
  for (let i = 0; i < n; i++) {
    const nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    const entryName = buf.slice(p + 46, p + 46 + nl).toString('utf8');
    const off = buf.readUInt32LE(p + 42), size = buf.readUInt32LE(p + 20), crc = buf.readUInt32LE(p + 16);
    if (entryName === name) {
      const lnl = buf.readUInt16LE(off + 26), lel = buf.readUInt16LE(off + 28);
      const data = zlib.inflateRawSync(buf.slice(off + 30 + lnl + lel, off + 30 + lnl + lel + size));
      assert.equal(exportx.crc32(data), crc, `bad CRC for ${name}`);
      return data.toString('utf8');
    }
    p += 46 + nl + el + cl;
  }
  return null;
}

test('export: datasets embedded in a built report become a workbook', () => {
  const ds = (name, data) => zlib.gzipSync(Buffer.from(JSON.stringify({ name, data }))).toString('base64');
  const html = '<html><head></head><body><script>\nvar __INLINE_FILES_GZ__ = ["'
    + ds('sales.json', { columns: [{ name: 'region' }, { name: 'revenue' }], rows: [{ region: 'North', revenue: 150 }, { region: 'Sổ <&> "x"', revenue: 30.5 }] }) + '","'
    + ds('targets.json', [{ month: '2026-12', target: 1000 }]) + '"];\nvar other = "x";</script></body></html>';
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-x-')), 'r.html');
  fs.writeFileSync(f, html);
  const d = exportx.datasets(f);
  assert.deepEqual(d.map((x) => x.name), ['sales', 'targets']);
  assert.deepEqual(d[0].rows, [['North', 150], ['Sổ <&> "x"', 30.5]]);
  assert.deepEqual(d[1].columns, ['month', 'target']);
  const wb = exportx.workbookFor(f);
  assert.equal(wb.sheets, 2);
  const s1 = unzip(wb.buf, 'xl/worksheets/sheet1.xml');
  assert.match(s1, /<v>150<\/v>/);
  assert.match(s1, /Sổ &lt;&amp;&gt; &quot;x&quot;/);
  assert.match(unzip(wb.buf, 'xl/workbook.xml'), /name="targets"/);
  assert.ok(unzip(wb.buf, '[Content_Types].xml'));
});

test('export: a finished HTML file without embedded data gives no workbook', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-x-')), 'r.html');
  fs.writeFileSync(f, '<html><body>Hello</body></html>');
  assert.equal(exportx.workbookFor(f), null);
});

test('email: SMTP conversation, authentication, one recipient, attachment', async () => {
  const received = [];
  const srv = net.createServer((s) => {
    let data = false, buf = '', msg = '';
    s.on('error', () => {});                      // Windows resets the socket after QUIT
    s.write('220 fake ESMTP\r\n');
    s.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const l = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) { if (l === '.') { data = false; received.push(msg); s.write('250 queued\r\n'); } else msg += l + '\n'; continue; }
        if (/^EHLO/i.test(l)) s.write('250-fake\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (/^AUTH PLAIN /i.test(l)) s.write(Buffer.from(l.slice(11), 'base64').toString() === '\0u\0p' ? '235 ok\r\n' : '535 no\r\n');
        else if (/^MAIL FROM:<dixi@example.com>/i.test(l)) s.write('250 ok\r\n');
        else if (/^RCPT TO:<a@example.com>/i.test(l)) s.write('250 ok\r\n');
        else if (/^RCPT TO:/i.test(l)) s.write('550 unknown user\r\n');
        else if (/^DATA/i.test(l)) { data = true; msg = ''; s.write('354 go\r\n'); }
        else if (/^QUIT/i.test(l)) { s.write('221 bye\r\n'); s.end(); }
        else s.write('500 ?\r\n');
      }
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const c = { host: '127.0.0.1', port: srv.address().port, user: 'u', pass: 'p', from: 'Dixi <dixi@example.com>', secure: false, rejectUnauthorized: true };
  const raw = email._mailText({ from: c.from, to: 'a@example.com', subject: 'Báo cáo · tuần', text: 'hi', html: '<p>hi</p>',
    attachments: [{ name: 'Số liệu.xlsx', ascii: 'So lieu.xlsx', type: 'application/octet-stream', data: Buffer.from('xlsx-bytes') }] });
  await email._smtp(c, 'a@example.com', raw);
  assert.equal(received.length, 1);
  assert.match(received[0], /^Subject: =\?UTF-8\?B\?/m, 'non-ASCII subject not encoded');
  assert.match(received[0], /filename\*=UTF-8''S%E1%BB%91%20li%E1%BB%87u\.xlsx/);
  assert.ok(received[0].includes(Buffer.from('xlsx-bytes').toString('base64')));
  await assert.rejects(email._smtp(c, 'b@example.com', raw), /unknown user/);
  await assert.rejects(email._smtp(Object.assign({}, c, { pass: 'wrong' }), 'a@example.com', raw), /Mail server/);
  srv.close();
});

test('email: a notice of Dixi itself reaches each person once; without SMTP nothing is sent', async () => {
  const got = [];
  const srv = net.createServer((s) => {
    let data = false, msg = '';
    s.on('error', () => {});                      // Windows resets the socket after QUIT
    s.write('220 fake ESMTP\r\n');
    s.on('data', (d) => d.toString('utf8').split('\r\n').forEach((l) => {
      if (data) { if (l === '.') { data = false; got.push(msg); s.write('250 queued\r\n'); } else msg += l + '\n'; return; }
      if (!l) return;
      if (/^DATA/i.test(l)) { data = true; msg = ''; s.write('354 go\r\n'); } else if (/^QUIT/i.test(l)) { s.write('221 bye\r\n'); s.end(); } else s.write('250 ok\r\n');
    }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const was = Object.assign({}, process.env), DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-n-'));
  email.init({ DATA, publicUrl: () => 'https://dixi.example.com/', isAdmin: () => false });
  const message = { subject: 'Access request: A001\r\nBcc: x@example.com', lines: ['ana@example.com requests access.', 'Message: <b>now</b>'], button: 'Open Dixi', path: '' };
  try {
    delete process.env.DIXI_SMTP_HOST;
    await email.notify(['lead@example.com'], message); assert.equal(got.length, 0);
    Object.assign(process.env, { DIXI_SMTP_HOST: '127.0.0.1', DIXI_SMTP_PORT: String(srv.address().port), DIXI_SMTP_FROM: 'Dixi <dixi@example.com>' });
    await email.notify(['Lead@example.com', 'lead@example.com', 'not an address'], message);
    assert.equal(got.length, 1);
    assert.doesNotMatch(got[0], /^Bcc:/m, 'a line break in a title adds no header');
    const text = [...got[0].matchAll(/base64\n\n([A-Za-z0-9+/=\n]+)/g)].map((m) => Buffer.from(m[1], 'base64').toString('utf8')).join('\n') + got[0];
    assert.match(text, /https:\/\/dixi\.example\.com\//); assert.match(text, /&lt;b&gt;now/);
  } finally { process.env = was; srv.close(); }
});
