// version.ts — the running Dixi version: package.json, or the BUILD file a release image writes
// ("version 1.2.3 commit abc123 built 2026-12-21"). Served at /_dixi/version and shown under Settings → About.

import fs = require('node:fs');
import path = require('node:path');

let pb: { version: string; commit: string; built: string } | null = null;
function version() {
  if (pb) return pb;
  let v = '0.0.0', commit = '', built = '';
  try { v = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).version || v; } catch { /* ignore */ }
  try {
    const t = fs.readFileSync(path.join(__dirname, '..', 'BUILD'), 'utf8');
    v = (/version (\S+)/.exec(t) || [])[1] || v;
    commit = (/commit (\S+)/.exec(t) || [])[1] || '';
    built = (/built (\S+)/.exec(t) || [])[1] || '';
  } catch { /* dev run */ }
  pb = { version: v, commit, built };
  return pb;
}

export { version };
