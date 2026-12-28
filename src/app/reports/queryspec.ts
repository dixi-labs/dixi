// queryspec.ts — what one entry of «queries» in spec.json may say, and what of it reaches the process that asks the source.
//
// Whoever writes the package (an editor, an AI) writes this entry. The process gets the settings below and nothing else: until
// 28.12.2026 the whole entry was passed on, so an entry could bring its own «sqlFile» (any file of the server) or «sql» (a statement
// nobody had checked). The path of the .sql file is worked out here, from the package.

import type { Dict } from '../types/core.js';
import path = require('node:path');

const PASSED = ['label', 'file', 'connection', 'range', 'path', 'spreadsheetId', 'format', 'rowsPath', 'header', 'time', 'clock', 'window', 'compared', 'mode', 'ttl'];
/** Names the engine uses itself: a package that brings one is refused, also when it was stored before. */
const OWN = ['sql', 'sqlFile', 'url', 'limit', 'maxRows', 'timeoutMs'];

/** → a sentence when the entry brings something only the engine may say, otherwise ''. */
function refused(q: Dict) {
  const k = OWN.find((x) => q && Object.prototype.hasOwnProperty.call(q, x));
  return k ? `spec.json: query ${String(q.label || '').slice(0, 20)} may not contain "${k}". Put the SQL in a queries/*.sql file and name it in "file".` : '';
}
/** DIXI_QUERY of one entry; `pkg` = the folder of the package. */
function forChild(q: Dict, pkg: string) {
  const no = refused(q); if (no) throw new Error(no);
  const out: Dict = {};
  for (const k of PASSED) if (q[k] !== undefined) out[k] = q[k];
  if (typeof q.file === 'string') {
    const f = path.resolve(pkg, q.file);
    if (!/^queries\/[A-Za-z0-9._-]+\.sql$/.test(q.file) || !f.startsWith(path.resolve(pkg) + path.sep)) throw new Error(`spec.json: query ${q.label} must point to a queries/*.sql file.`);
    out.sqlFile = f;
  }
  return JSON.stringify(out);
}

export = { refused, forChild };
