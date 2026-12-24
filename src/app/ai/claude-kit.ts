// claude-kit.ts — «Build with AI»: the Claude plugin for THIS Dixi, built on request.
//
//   GET /_claude/plugin.zip   (signed-in people, not the anonymous guest)
//
// The zip holds the Dixi MCP server address of this installation (.mcp.json → <origin>/mcp) and the skills
// `dixi` + `dixi-build-dashboard` (integrations/claude-plugin in the repo, copied to /app/claude-plugin by the
// Dockerfile). Built per request so every customer installation hands out its OWN address — a zip with
// usedixi.com inside would connect a customer's Claude to the wrong server.
// Upload it in claude.ai (Settings → Plugins), or unzip the skills folder into ~/.claude/skills for Claude Code.

import type { Dict, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import zlib = require('node:zlib');

const ctx = ({ isGuest: () => true, origin: () => '' } as any);

function pluginDir() {
  for (const d of [path.join(__dirname, '..', 'claude-plugin'), path.join(__dirname, '..', '..', 'integrations', 'claude-plugin')]) {
    if (fs.existsSync(path.join(d, 'skills'))) return d;
  }
  return '';
}

/** Public origin: DIXI_ORIGIN / DIXI_DOMAIN (same rule as mcp.js), else what the proxy says. */
function originOf(req: Req) {
  const g = ctx.origin();
  if (g) return g;
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  return proto + '://' + String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
}

// ── minimal zip writer (deflate) ──────────────────────────────────────────────
function zip(files: any) {
  const parts: any[] = [], central: any[] = [];
  let off = 0;
  const dosTime = (d: Date) => ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;
  const dosDate = (d: Date) => (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
  const now = new Date();
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const raw = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8');
    const comp = zlib.deflateRawSync(raw);
    const crc = zlib.crc32(raw) >>> 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(dosTime(now), 10); lh.writeUInt16LE(dosDate(now), 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    parts.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(dosTime(now), 12); ch.writeUInt16LE(dosDate(now), 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(off, 42);
    central.push(ch, name);
    off += lh.length + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

function buildPlugin(origin: string) {
  const root = pluginDir();
  if (!root) return null;
  const files: any[] = [];
  (function walk(rel) {
    for (const d of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = rel ? rel + '/' + d.name : d.name;
      if (d.isDirectory()) walk(r);
      else if (d.isFile() && r !== 'README.md' && r !== '.mcp.json' && r !== '.claude-plugin/plugin.json') files.push({ name: r, data: fs.readFileSync(path.join(root, r)) });
    }
  })('skills');
  let ver = '1.0.0';
  try { ver = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8')).version || ver; } catch (e) { /* default */ }
  const host = origin.replace(/^https?:\/\//, '');
  files.unshift(
    { name: '.mcp.json', data: JSON.stringify({ mcpServers: { dixi: { type: 'http', url: origin + '/mcp' } } }, null, 2) + '\n' },
    { name: '.claude-plugin/plugin.json', data: JSON.stringify({
      name: 'dixi', version: ver,
      description: `Connect Claude to Dixi at ${host}: read your reports and their data, propose report changes that a person approves in Dixi, and build reports from Dashboard Builder versions.`,
      author: { name: 'Dixi', url: 'https://usedixi.com' }, homepage: origin, keywords: ['reports', 'dashboards', 'mcp', 'dixi'],
    }, null, 2) + '\n' },
  );
  return zip(files);
}

function init(o: Dict) { Object.assign(ctx, o); }

function api(req: Req, res: Res, url: URL, user: User) {
  if (url.pathname !== '/_claude/plugin.zip') return false;
  if (req.method !== 'GET') { res.writeHead(405); res.end(); return true; }
  if (!user || ctx.isGuest(user)) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Sign in to download the Claude plugin.'); return true; }
  const buf = buildPlugin(originOf(req));
  if (!buf) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('The Claude plugin is not in this package.'); return true; }
  res.writeHead(200, { 'content-type': 'application/zip', 'content-length': buf.length, 'cache-control': 'no-store',
    'content-disposition': 'attachment; filename="dixi-claude-plugin.zip"', 'x-content-type-options': 'nosniff' });
  res.end(buf);
  return true;
}

export { init, api, zip };
