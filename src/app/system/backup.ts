// backup.ts — automatic backups of the Dixi data folder.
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

import type { Dict, Req, Res, User } from '../types/core.js';
import http = require('node:http');
import https = require('node:https');
import fs = require('node:fs');
import path = require('node:path');
import zlib = require('node:zlib');
import crypto = require('node:crypto');
import { jsonTo } from '../lib/http-util.js';

const ctx = ({ WORK: '', isAdmin: () => false } as any);
const TEN = /^dixi-data-\d{4}-\d{2}-\d{2}-\d{4}\.tar\.gz$/;
let running = false;
let lastRun: any = null;          // { at, ok, file, bytes, ms, error }

function backupDir() { return path.join(ctx.WORK, '_backups'); }
function isOn() { return String(process.env.DIXI_BACKUP || '1') !== '0'; }
function keepCount() { return Math.max(1, Math.min(365, Number(process.env.DIXI_BACKUP_KEEP) || 14)); }
function runTime() { const m = /^(\d{1,2}):(\d{2})$/.exec(String(process.env.DIXI_BACKUP_AT || '02:30')); return m ? [+m[1], +m[2]] : [2, 30]; }
import TZ = require('../lib/tz.js');
function timeLabel(ms: number) { const d = TZ.text(ms); return d.slice(0, 10) + '-' + d.slice(11, 13) + d.slice(14, 16); }

// ── Minimal tar writer (POSIX ustar + PAX header for long names) ────────────────────────────────────────────
function oct(n: number, len: number) { return n.toString(8).padStart(len - 1, '0') + '\0'; }
function header(name: string, size: number, mtime: number, type: string) {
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
function pad(n: number) { return Buffer.alloc((512 - (n % 512)) % 512); }
function paxFor(name: string) {
  // record = "<len> path=<name>\n", where <len> counts itself
  const body = ` path=${name}\n`;
  let len = Buffer.byteLength(body) + 1;
  while (String(len).length + Buffer.byteLength(body) !== len) len = String(len).length + Buffer.byteLength(body);
  const rec = Buffer.from(len + body);
  return Buffer.concat([header('PaxHeader/' + name.slice(-80), rec.length, Date.now(), 'x'), rec, pad(rec.length)]);
}
function entryHeader(name: any, size: number, mtime: number, type: string) {
  const long = Buffer.byteLength(name) > 100;
  return long ? Buffer.concat([paxFor(name), header(name.slice(0, 100), size, mtime, type)]) : header(name, size, mtime, type);
}

/** Every file under the data folder, except the backups themselves, the copies of files on S3 / Google Cloud Storage (_files) and temporary files. */
function listFiles(root: string) {
  const out: any[] = [];
  (function walk(rel) {
    let ds: any[] = [];
    try { ds = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch (e) { return; }
    for (const d of ds) {
      const r = rel ? rel + '/' + d.name : d.name;
      if (!rel && (d.name === '_backups' || d.name === '_files' || d.name === 'tmp' || d.name === '.tmp')) continue;
      if (d.isDirectory()) { out.push({ r, dir: true }); walk(r); }
      else if ((!rel || rel === '_data') && d.name.endsWith('.json.bak')) continue;       // the second copy of a ledger (lib/ledger.ts)
      else if (d.isFile() && !/\.(tmp|partial)$/.test(d.name)) out.push({ r, dir: false });
    }
  })('');
  return out;
}

function run(reason: string) {
  if (running) return Promise.resolve(lastRun);
  running = true;
  const t0 = Date.now();
  const dir = backupDir();
  const file = 'dixi-data-' + timeLabel(t0) + '.tar.gz';
  const target = path.join(dir, file), tmpFile = target + '.partial';
  return new Promise<any>((ok) => {
    const finish = (err: any) => {
      running = false;
      if (err) { try { fs.unlinkSync(tmpFile); } catch (e) { /* ignore */ } }
      let bytes = 0;
      if (!err) { try { fs.renameSync(tmpFile, target); bytes = fs.statSync(target).size; } catch (e) { err = e; } }
      lastRun = { at: t0, ok: !err, file: err ? '' : file, bytes, ms: Date.now() - t0, error: err ? String(err.message || err) : '', reason: reason };
      try { fs.writeFileSync(path.join(dir, 'last.json'), JSON.stringify(lastRun)); } catch (e) { /* ignore */ }
      console.log(`[backup] ${lastRun.ok ? 'ok ' + file + ' · ' + Math.round(bytes / 1024) + ' KB' : 'FAILED: ' + lastRun.error} · ${lastRun.ms} ms (${reason})`);
      if (!lastRun.ok) return ok(lastRun);
      pruneOld();
      // Off-site copy, when configured; the local backup is already safe whatever happens here.
      dayLen(file).then((result) => {
        if (result) { lastRun.offsite = result; try { fs.writeFileSync(path.join(dir, 'last.json'), JSON.stringify(lastRun)); } catch (e) { /* ignore */ } }
        ok(lastRun);
      }).catch((e) => { lastRun.offsite = { ok: false, at: Date.now(), error: e.message }; ok(lastRun); });
    };
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      // Do not fill the disk: need room for about one more backup of the same size.
      const lastBytes = lastRun && lastRun.bytes ? lastRun.bytes : 0;
      if (fs.statfsSync) { const s = fs.statfsSync(dir); if (s.bavail * s.bsize < Math.max(200 * 1048576, lastBytes * 2)) throw new Error('Not enough free disk space for a backup.'); }
      const gz = zlib.createGzip({ level: 6 });
      const out = fs.createWriteStream(tmpFile, { mode: 0o600 });
      gz.pipe(out);
      out.on('finish', () => finish(null));
      out.on('error', finish); gz.on('error', finish);
      const ds = listFiles(ctx.WORK);
      let i = 0;
      const sendNext = () => {
        while (i < ds.length) {
          const e = ds[i++];
          const full = path.join(ctx.WORK, e.r);
          let st; try { st = fs.statSync(full); } catch (er) { continue; }   // deleted meanwhile
          if (e.dir) { gz.write(entryHeader(e.r + '/', 0, st.mtimeMs, '5')); continue; }
          let buf; try { buf = fs.readFileSync(full); } catch (er) { continue; }
          gz.write(entryHeader(e.r, buf.length, st.mtimeMs, '0')); gz.write(buf);
          const more = gz.write(pad(buf.length));
          if (!more) { gz.once('drain', sendNext); return; }
        }
        gz.end(Buffer.alloc(1024));
      };
      sendNext();
    } catch (e) { finish(e); }
  });
}

function listBackups() {
  try {
    return fs.readdirSync(backupDir()).filter((f) => TEN.test(f)).sort().reverse().map((f) => {
      const st = fs.statSync(path.join(backupDir(), f));
      return { file: f, bytes: st.size, at: st.mtimeMs };
    });
  } catch (e) { return []; }
}
function pruneOld() { listBackups().slice(keepCount()).forEach((b) => { try { fs.unlinkSync(path.join(backupDir(), b.file)); } catch (e) { /* ignore */ } }); }

// ── Off-site copy: S3-compatible PUT, AWS Signature V4 ─────────────────────────────────────────────────────
const s3 = () => {
  const e = process.env;
  if (!e.DIXI_BACKUP_S3_ENDPOINT || !e.DIXI_BACKUP_S3_BUCKET || !e.DIXI_BACKUP_S3_KEY || !e.DIXI_BACKUP_S3_SECRET) return null;
  let u; try { u = new URL(e.DIXI_BACKUP_S3_ENDPOINT); } catch (er) { return null; }
  const style = (e.DIXI_BACKUP_S3_STYLE || (/amazonaws\.com$|digitaloceanspaces\.com$/.test(u.hostname) ? 'virtual' : 'path')).toLowerCase();
  return { u, bucket: e.DIXI_BACKUP_S3_BUCKET, key: e.DIXI_BACKUP_S3_KEY, secret: e.DIXI_BACKUP_S3_SECRET,
    region: e.DIXI_BACKUP_S3_REGION || 'us-east-1', prefix: (e.DIXI_BACKUP_S3_PREFIX === undefined ? 'dixi/' : e.DIXI_BACKUP_S3_PREFIX), style };
};
const hm = (k: any, v: any) => crypto.createHmac('sha256', k).update(v).digest();
const sha = (v: any) => crypto.createHash('sha256').update(v).digest('hex');
const enc = (s: any) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
function dayLen(file: string) {
  const c = s3();
  if (!c) return Promise.resolve(null);
  const full = path.join(backupDir(), file);
  const size = fs.statSync(full).size;
  const objKey = (c.prefix + file).replace(/^\/+/, '');
  const host = c.style === 'virtual' ? `${c.bucket}.${c.u.host}` : c.u.host;
  const objectPath = (c.style === 'virtual' ? '' : '/' + enc(c.bucket)) + '/' + objKey.split('/').map(enc).join('/');
  const amz = new Date().toISOString().replace(/[-:]|\.\d{3}/g, ''), day = amz.slice(0, 8);
  const h: Dict = { host, 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD', 'x-amz-date': amz };
  const headerNames = Object.keys(h).sort();
  const canonical = ['PUT', objectPath, '', headerNames.map((k) => k + ':' + h[k]).join('\n'), '', headerNames.join(';'), 'UNSIGNED-PAYLOAD'].join('\n');
  const credentialScope = `${day}/${c.region}/s3/aws4_request`;
  const signature = hm(hm(hm(hm(hm('AWS4' + c.secret, day), c.region), 's3'), 'aws4_request'), ['AWS4-HMAC-SHA256', amz, credentialScope, sha(canonical)].join('\n')).toString('hex');
  const lib = c.u.protocol === 'http:' ? http : https;
  const t0 = Date.now();
  return new Promise<any>((ok) => {
    const req = lib.request({ method: 'PUT', hostname: c.style === 'virtual' ? host : c.u.hostname, port: c.u.port || undefined, path: objectPath,
      headers: Object.assign({}, h, { 'content-length': size, 'content-type': 'application/gzip',
        authorization: `AWS4-HMAC-SHA256 Credential=${c.key}/${credentialScope}, SignedHeaders=${headerNames.join(';')}, Signature=${signature}` }), timeout: 30 * 60000 }, (res) => {
      let body = ''; res.on('data', (d) => { if (body.length < 2000) body += d; });
      res.on('end', () => {
        const result = res.statusCode! >= 200 && res.statusCode! < 300
          ? { ok: true, at: Date.now(), key: objKey, bucket: c.bucket, ms: Date.now() - t0 }
          : { ok: false, at: Date.now(), error: `Storage returned ${res.statusCode}: ${(/<Message>([^<]*)/.exec(body) || [])[1] || body.slice(0, 200)}` };
        console.log(`[backup] off-site ${result.ok ? 'ok s3://' + c.bucket + '/' + objKey : 'FAILED: ' + result.error}`);
        ok(result);
      });
    });
    req.on('timeout', () => req.destroy(new Error('Upload timed out.')));
    req.on('error', (e) => { console.log(`[backup] off-site FAILED: ${e.message}`); ok({ ok: false, at: Date.now(), error: e.message }); });
    fs.createReadStream(full).on('error', (e) => req.destroy(e)).pipe(req);
  });
}

/** For Health and the cockpit. */
function status() {
  const ds = listBackups();
  const c = s3();
  return { enabled: isOn(), managed: process.env.DIXI_MANAGED === '1', keep: keepCount(), at: (process.env.DIXI_BACKUP_AT || '02:30'), running: running, last: lastRun,
    offsite: c ? { configured: true, where: `${c.u.host}/${c.bucket}/${c.prefix}` } : { configured: false },
    count: ds.length, newest: ds[0] || null, totalBytes: ds.reduce((a, b) => a + b.bytes, 0) };
}

function schedule() {
  // Check every 10 minutes whether today's backup is due and not done yet.
  const tick = () => {
    if (!isOn() || running) return;
    const [h, m] = runTime();
    const now = new Date(TZ.toLocal(Date.now()));
    const hom = now.toISOString().slice(0, 10);
    const minutesPast = now.getUTCHours() * 60 + now.getUTCMinutes() >= h * 60 + m;
    const newest = listBackups()[0];
    const hasToday = newest && newest.file.slice(10, 20) === hom;
    if (minutesPast && !hasToday) run('nightly');
  };
  setTimeout(tick, 90 * 1000).unref();
  setInterval(tick, 10 * 60 * 1000).unref();
}

function init(o: Dict) {
  Object.assign(ctx, o);
  try { lastRun = JSON.parse(fs.readFileSync(path.join(backupDir(), 'last.json'), 'utf8')); } catch (e) { /* none yet */ }
  if (isOn()) schedule();
}

function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  if (!p.startsWith('/_backup/')) return false;
  const json = jsonTo(res);
  if (!ctx.isAdmin(user)) { json(403, { error: 'Only admins can manage backups.' }); return true; }
  if (req.method === 'GET' && p === '/_backup/list') { json(200, Object.assign(status(), { backups: listBackups() })); return true; }
  if (req.method === 'POST' && p === '/_backup/run') {
    if (running) { json(409, { error: 'A backup is already running.' }); return true; }
    run('manual by ' + (user && user.email || 'admin')).then((result) => json(result.ok ? 200 : 500, result.ok ? result : { error: result.error }));
    return true;
  }
  if (req.method === 'GET' && p === '/_backup/download') {
    const f = String(url.searchParams.get('f') || '');
    if (!TEN.test(f)) { json(400, { error: 'Unknown backup.' }); return true; }
    const full = path.join(backupDir(), f);
    let st; try { st = fs.statSync(full); } catch (e) { json(404, { error: 'This backup no longer exists.' }); return true; }
    res.writeHead(200, { 'content-type': 'application/gzip', 'content-length': st.size, 'cache-control': 'no-store',
      'content-disposition': 'attachment; filename="' + f + '"', 'x-content-type-options': 'nosniff' });
    fs.createReadStream(full).pipe(res);
    return true;
  }
  json(404, { error: 'Not found.' });
  return true;
}

export { init, api, status, run };
