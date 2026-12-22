// backup.js — automatic backups of the Dixi data folder.
//
// Every night (DIXI_BACKUP_AT, default 02:30, server time zone of the schedule = the installation's, tz.js, like the rest of Dixi)
// the whole data folder (WORK_DIR: reports, periods, ledgers, settings) is written to
// <WORK_DIR>/_backups/dixi-data-<date>-<time>.tar.gz. The last DIXI_BACKUP_KEEP files (default 14) are kept.
// DIXI_BACKUP=0 turns it off («Back up now» still works). DIXI_MANAGED=1 (Dixi Managed): the operator backs up every night
// outside the customer's storage, and the page says so instead of explaining .env settings they cannot reach.
// The archive is a standard tar.gz: restore with `tar xzf` (docs/customer/install.md §10).
//
// What is NOT inside: DIXI_SECRET_KEY (it lives in .env). Connection secrets in the backup are encrypted with that key,
// so a stolen backup does not give away passwords — and a backup without the key cannot decrypt them either.
// Backups stay on the same disk: they protect against mistakes and corruption, not against losing the server.
// Admins download them from Settings → Backups to keep a copy elsewhere.
//
// OFF-SITE COPY (15.12.2026): with DIXI_BACKUP_S3_* set, every backup is also uploaded to S3-compatible storage
// (AWS S3, DigitalOcean Spaces, Backblaze B2, Wasabi, MinIO…), so losing the server no longer loses the data.
//   DIXI_BACKUP_S3_ENDPOINT  https://sgp1.digitaloceanspaces.com · https://s3.ap-southeast-1.amazonaws.com · http://minio:9000
//   DIXI_BACKUP_S3_BUCKET · DIXI_BACKUP_S3_KEY · DIXI_BACKUP_S3_SECRET · DIXI_BACKUP_S3_REGION (default us-east-1)
//   DIXI_BACKUP_S3_PREFIX (default dixi/) · DIXI_BACKUP_S3_STYLE path | virtual (default: virtual for AWS / Spaces, else path)
// Old copies there are removed by the bucket's own lifecycle rule (docs/customer/install.md), not by Dixi: a stolen app
// key then cannot erase the off-site history. Signed with AWS Signature V4, streamed from disk — no SDK, no npm package.
//
// Routes (admins only): GET /_backup/list · POST /_backup/run · GET /_backup/download?f=<file>
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ctx = /** @type {any} */ ({ WORK: '', isAdmin: () => false });
const TEN = /^dixi-data-\d{4}-\d{2}-\d{2}-\d{4}\.tar\.gz$/;
let dangChay = false;
let lanCuoi = null;          // { at, ok, file, bytes, ms, error }

function thuMuc() { return path.join(ctx.WORK, '_backups'); }
function bat() { return String(process.env.DIXI_BACKUP || '1') !== '0'; }
function giu() { return Math.max(1, Math.min(365, Number(process.env.DIXI_BACKUP_KEEP) || 14)); }
function gioChay() { const m = /^(\d{1,2}):(\d{2})$/.exec(String(process.env.DIXI_BACKUP_AT || '02:30')); return m ? [+m[1], +m[2]] : [2, 30]; }
const TZ = require('./tz.js');
function nhanGio(ms) { const d = TZ.text(ms); return d.slice(0, 10) + '-' + d.slice(11, 13) + d.slice(14, 16); }

// ── Minimal tar writer (POSIX ustar + PAX header for long names) ────────────────────────────────────────────
function oct(n, len) { return n.toString(8).padStart(len - 1, '0') + '\0'; }
function header(name, size, mtime, type) {
  const b = Buffer.alloc(512);
  b.write(name.slice(0, 100), 0, 'utf8');
  b.write(oct(type === '5' ? 0o755 : 0o644, 8), 100);
  b.write(oct(0, 8), 108); b.write(oct(0, 8), 116);
  b.write(oct(size, 12), 124);
  b.write(oct(Math.floor(mtime / 1000), 12), 136);
  b.fill(' ', 148, 156);
  b.write(type, 156);
  b.write('ustar\0', 257); b.write('00', 263);
  let sum = 0; for (let i = 0; i < 512; i++) sum += b[i];
  b.write(oct(sum, 7) + ' ', 148);
  return b;
}
function pad(n) { return Buffer.alloc((512 - (n % 512)) % 512); }
function paxFor(name) {
  // record = "<len> path=<name>\n", where <len> counts itself
  const body = ` path=${name}\n`;
  let len = Buffer.byteLength(body) + 1;
  while (String(len).length + Buffer.byteLength(body) !== len) len = String(len).length + Buffer.byteLength(body);
  const rec = Buffer.from(len + body);
  return Buffer.concat([header('PaxHeader/' + name.slice(-80), rec.length, Date.now(), 'x'), rec, pad(rec.length)]);
}
function entryHeader(name, size, mtime, type) {
  const long = Buffer.byteLength(name) > 100;
  return long ? Buffer.concat([paxFor(name), header(name.slice(0, 100), size, mtime, type)]) : header(name, size, mtime, type);
}

/** Every file under the data folder, except the backups themselves and temporary files. */
function danhSach(goc) {
  const ra = [];
  (function di(rel) {
    let ds = [];
    try { ds = fs.readdirSync(path.join(goc, rel), { withFileTypes: true }); } catch (e) { return; }
    for (const d of ds) {
      const r = rel ? rel + '/' + d.name : d.name;
      if (!rel && (d.name === '_backups' || d.name === 'tmp' || d.name === '.tmp')) continue;
      if (d.isDirectory()) { ra.push({ r, dir: true }); di(r); }
      else if (d.isFile() && !/\.(tmp|partial)$/.test(d.name)) ra.push({ r, dir: false });
    }
  })('');
  return ra;
}

function chay(lyDo) {
  if (dangChay) return Promise.resolve(lanCuoi);
  dangChay = true;
  const t0 = Date.now();
  const dir = thuMuc();
  const file = 'dixi-data-' + nhanGio(t0) + '.tar.gz';
  const dich = path.join(dir, file), tam = dich + '.partial';
  return new Promise((ok) => {
    const xong = (err) => {
      dangChay = false;
      if (err) { try { fs.unlinkSync(tam); } catch (e) { /* ignore */ } }
      let bytes = 0;
      if (!err) { try { fs.renameSync(tam, dich); bytes = fs.statSync(dich).size; } catch (e) { err = e; } }
      lanCuoi = { at: t0, ok: !err, file: err ? '' : file, bytes, ms: Date.now() - t0, error: err ? String(err.message || err) : '', reason: lyDo };
      try { fs.writeFileSync(path.join(dir, 'last.json'), JSON.stringify(lanCuoi)); } catch (e) { /* ignore */ }
      console.log(`[backup] ${lanCuoi.ok ? 'ok ' + file + ' · ' + Math.round(bytes / 1024) + ' KB' : 'FAILED: ' + lanCuoi.error} · ${lanCuoi.ms} ms (${lyDo})`);
      if (!lanCuoi.ok) return ok(lanCuoi);
      donCu();
      // Off-site copy, when configured; the local backup is already safe whatever happens here.
      dayLen(file).then((kq) => {
        if (kq) { lanCuoi.offsite = kq; try { fs.writeFileSync(path.join(dir, 'last.json'), JSON.stringify(lanCuoi)); } catch (e) { /* ignore */ } }
        ok(lanCuoi);
      }).catch((e) => { lanCuoi.offsite = { ok: false, at: Date.now(), error: e.message }; ok(lanCuoi); });
    };
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      // Do not fill the disk: need room for about one more backup of the same size.
      const cu = lanCuoi && lanCuoi.bytes ? lanCuoi.bytes : 0;
      if (fs.statfsSync) { const s = fs.statfsSync(dir); if (s.bavail * s.bsize < Math.max(200 * 1048576, cu * 2)) throw new Error('Not enough free disk space for a backup.'); }
      const gz = zlib.createGzip({ level: 6 });
      const out = fs.createWriteStream(tam, { mode: 0o600 });
      gz.pipe(out);
      out.on('finish', () => xong(null));
      out.on('error', xong); gz.on('error', xong);
      const ds = danhSach(ctx.WORK);
      let i = 0;
      const tiep = () => {
        while (i < ds.length) {
          const e = ds[i++];
          const full = path.join(ctx.WORK, e.r);
          let st; try { st = fs.statSync(full); } catch (er) { continue; }   // deleted meanwhile
          if (e.dir) { gz.write(entryHeader(e.r + '/', 0, st.mtimeMs, '5')); continue; }
          let buf; try { buf = fs.readFileSync(full); } catch (er) { continue; }
          gz.write(entryHeader(e.r, buf.length, st.mtimeMs, '0')); gz.write(buf);
          const more = gz.write(pad(buf.length));
          if (!more) { gz.once('drain', tiep); return; }
        }
        gz.end(Buffer.alloc(1024));
      };
      tiep();
    } catch (e) { xong(e); }
  });
}

function dsBan() {
  try {
    return fs.readdirSync(thuMuc()).filter((f) => TEN.test(f)).sort().reverse().map((f) => {
      const st = fs.statSync(path.join(thuMuc(), f));
      return { file: f, bytes: st.size, at: st.mtimeMs };
    });
  } catch (e) { return []; }
}
function donCu() { dsBan().slice(giu()).forEach((b) => { try { fs.unlinkSync(path.join(thuMuc(), b.file)); } catch (e) { /* ignore */ } }); }

// ── Off-site copy: S3-compatible PUT, AWS Signature V4 ─────────────────────────────────────────────────────
const s3 = () => {
  const e = process.env;
  if (!e.DIXI_BACKUP_S3_ENDPOINT || !e.DIXI_BACKUP_S3_BUCKET || !e.DIXI_BACKUP_S3_KEY || !e.DIXI_BACKUP_S3_SECRET) return null;
  let u; try { u = new URL(e.DIXI_BACKUP_S3_ENDPOINT); } catch (er) { return null; }
  const style = (e.DIXI_BACKUP_S3_STYLE || (/amazonaws\.com$|digitaloceanspaces\.com$/.test(u.hostname) ? 'virtual' : 'path')).toLowerCase();
  return { u, bucket: e.DIXI_BACKUP_S3_BUCKET, key: e.DIXI_BACKUP_S3_KEY, secret: e.DIXI_BACKUP_S3_SECRET,
    region: e.DIXI_BACKUP_S3_REGION || 'us-east-1', prefix: (e.DIXI_BACKUP_S3_PREFIX === undefined ? 'dixi/' : e.DIXI_BACKUP_S3_PREFIX), style };
};
const hm = (k, v) => crypto.createHmac('sha256', k).update(v).digest();
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
function dayLen(file) {
  const c = s3();
  if (!c) return Promise.resolve(null);
  const full = path.join(thuMuc(), file);
  const size = fs.statSync(full).size;
  const objKey = (c.prefix + file).replace(/^\/+/, '');
  const host = c.style === 'virtual' ? `${c.bucket}.${c.u.host}` : c.u.host;
  const duong = (c.style === 'virtual' ? '' : '/' + enc(c.bucket)) + '/' + objKey.split('/').map(enc).join('/');
  const amz = new Date().toISOString().replace(/[-:]|\.\d{3}/g, ''), ngay = amz.slice(0, 8);
  const h = { host, 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD', 'x-amz-date': amz };
  const ten = Object.keys(h).sort();
  const chuan = ['PUT', duong, '', ten.map((k) => k + ':' + h[k]).join('\n'), '', ten.join(';'), 'UNSIGNED-PAYLOAD'].join('\n');
  const pham = `${ngay}/${c.region}/s3/aws4_request`;
  const ky = hm(hm(hm(hm(hm('AWS4' + c.secret, ngay), c.region), 's3'), 'aws4_request'), ['AWS4-HMAC-SHA256', amz, pham, sha(chuan)].join('\n')).toString('hex');
  const lib = c.u.protocol === 'http:' ? require('http') : require('https');
  const t0 = Date.now();
  return new Promise((ok) => {
    const req = lib.request({ method: 'PUT', hostname: c.style === 'virtual' ? host : c.u.hostname, port: c.u.port || undefined, path: duong,
      headers: Object.assign({}, h, { 'content-length': size, 'content-type': 'application/gzip',
        authorization: `AWS4-HMAC-SHA256 Credential=${c.key}/${pham}, SignedHeaders=${ten.join(';')}, Signature=${ky}` }), timeout: 30 * 60000 }, (res) => {
      let body = ''; res.on('data', (d) => { if (body.length < 2000) body += d; });
      res.on('end', () => {
        const kq = res.statusCode >= 200 && res.statusCode < 300
          ? { ok: true, at: Date.now(), key: objKey, bucket: c.bucket, ms: Date.now() - t0 }
          : { ok: false, at: Date.now(), error: `Storage returned ${res.statusCode}: ${(/<Message>([^<]*)/.exec(body) || [])[1] || body.slice(0, 200)}` };
        console.log(`[backup] off-site ${kq.ok ? 'ok s3://' + c.bucket + '/' + objKey : 'FAILED: ' + kq.error}`);
        ok(kq);
      });
    });
    req.on('timeout', () => req.destroy(new Error('Upload timed out.')));
    req.on('error', (e) => { console.log(`[backup] off-site FAILED: ${e.message}`); ok({ ok: false, at: Date.now(), error: e.message }); });
    fs.createReadStream(full).on('error', (e) => req.destroy(e)).pipe(req);
  });
}

/** For Health and the cockpit. */
function status() {
  const ds = dsBan();
  const c = s3();
  return { enabled: bat(), managed: process.env.DIXI_MANAGED === '1', keep: giu(), at: (process.env.DIXI_BACKUP_AT || '02:30'), running: dangChay, last: lanCuoi,
    offsite: c ? { configured: true, where: `${c.u.host}/${c.bucket}/${c.prefix}` } : { configured: false },
    count: ds.length, newest: ds[0] || null, totalBytes: ds.reduce((a, b) => a + b.bytes, 0) };
}

function lap() {
  // Check every 10 minutes whether today's backup is due and not done yet.
  const kiem = () => {
    if (!bat() || dangChay) return;
    const [h, m] = gioChay();
    const now = new Date(TZ.toLocal(Date.now()));
    const hom = now.toISOString().slice(0, 10);
    const daQua = now.getUTCHours() * 60 + now.getUTCMinutes() >= h * 60 + m;
    const moi = dsBan()[0];
    const coHomNay = moi && moi.file.slice(10, 20) === hom;
    if (daQua && !coHomNay) chay('nightly');
  };
  setTimeout(kiem, 90 * 1000).unref();
  setInterval(kiem, 10 * 60 * 1000).unref();
}

function init(o) {
  Object.assign(ctx, o);
  try { lanCuoi = JSON.parse(fs.readFileSync(path.join(thuMuc(), 'last.json'), 'utf8')); } catch (e) { /* none yet */ }
  if (bat()) lap();
}

function api(req, res, url, user) {
  const p = url.pathname;
  if (!p.startsWith('/_backup/')) return false;
  const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (!ctx.isAdmin(user)) { json(403, { error: 'Only admins can manage backups.' }); return true; }
  if (req.method === 'GET' && p === '/_backup/list') { json(200, Object.assign(status(), { backups: dsBan() })); return true; }
  if (req.method === 'POST' && p === '/_backup/run') {
    if (dangChay) { json(409, { error: 'A backup is already running.' }); return true; }
    chay('manual by ' + (user && user.email || 'admin')).then((kq) => json(kq.ok ? 200 : 500, kq.ok ? kq : { error: kq.error }));
    return true;
  }
  if (req.method === 'GET' && p === '/_backup/download') {
    const f = String(url.searchParams.get('f') || '');
    if (!TEN.test(f)) { json(400, { error: 'Unknown backup.' }); return true; }
    const full = path.join(thuMuc(), f);
    let st; try { st = fs.statSync(full); } catch (e) { json(404, { error: 'This backup no longer exists.' }); return true; }
    res.writeHead(200, { 'content-type': 'application/gzip', 'content-length': st.size, 'cache-control': 'no-store',
      'content-disposition': 'attachment; filename="' + f + '"', 'x-content-type-options': 'nosniff' });
    fs.createReadStream(full).pipe(res);
    return true;
  }
  json(404, { error: 'Not found.' });
  return true;
}

module.exports = { init, api, status, run: chay };
