// chartlibrary.ts: the Chart gallery page: every chart a Dixi report can draw, with when to use it, how to read it and the data it
// needs (library.ts). The page draws the samples with the code that draws reports, so what somebody chooses is what they get.
// Everybody who can sign in may look: the rows are made up, and nothing here writes.
//
//   GET /_charts/kit.js      what draws the charts, one file: also for the Dashboard Builder
//   GET /_charts/kit.css     the look of a report page, for a part of another page (a shadow root)

import type { Req, Res } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import crypto = require('node:crypto');

const read = (...f: string[]) => fs.readFileSync(path.join(__dirname, '..', ...f), 'utf8');
/** In the order they need each other. */
const PARTS = [['query', 'engine.js'], ['query', 'look.js'], ['viz', 'style.js'], ['query', 'metric.js'], ['page-kit', 'shapes.js'], ['page-kit', 'rows.js'], ['page-kit', 'draw.js'], ['chart-library', 'library.js']];
/** all: with the charts of charts.ts, which draw into an element; without, only what the Builder needs. */
const kit = (all = true) => (all ? PARTS.concat([['page-kit', 'charts.js']]) : PARTS).map((f) => read(...f).trimEnd()).join('\n') + '\n';

/** page.css for a shadow root: its variables stand on the host, and the page around it says when it is dark (data-dark). */
function css() {
  const s = read('page-kit', 'page.css'), at = '@media (prefers-color-scheme:dark){:root{', dark = s.indexOf(at), end = s.indexOf('}}', dark);
  if (dark < 0 || end < 0) throw new Error('page-kit/page.css: no dark colours.');
  return ':host{' + s.slice(s.indexOf(':root{') + 6, dark).trimEnd() + '\n:host([data-dark]){' + s.slice(dark + at.length, end + 1) + s.slice(end + 2).replace(/^html\{.*\n/m, '').replace(/^body\{margin:0;background:var\(--bg\);/m, ':host{');
}

const FILES: Record<string, { type: string; make: () => string }> = {
  '/_charts.client.js': { type: 'text/javascript', make: () => read('chart-library', 'chartlibrary.client.js') },
  '/_charts/kit.js': { type: 'text/javascript', make: () => kit() },
  '/_charts/kit.css': { type: 'text/css', make: css },
};
const made = new Map<string, { body: string; tag: string }>();

function api(req: Req, res: Res, url: URL) {
  const f = Object.prototype.hasOwnProperty.call(FILES, url.pathname) ? FILES[url.pathname] : null;
  if (!f || req.method !== 'GET') return false;
  let m = made.get(url.pathname);
  if (!m) { const body = f.make(); m = { body, tag: '"' + crypto.createHash('sha256').update(body).digest('hex').slice(0, 16) + '"' }; made.set(url.pathname, m); }
  const head = { 'content-type': f.type + '; charset=utf-8', 'cache-control': 'no-cache', etag: m.tag };
  if (req.headers['if-none-match'] === m.tag) { res.writeHead(304, head); res.end(); return true; }
  res.writeHead(200, head); res.end(m.body); return true;
}

export { api, kit, css };
