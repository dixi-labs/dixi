// cockpit-core/samples.ts — the reports «Load samples» adds: where their files are.
// Three finished pages (samples/dist) and one report that refreshes (samples/sales-package): charts, filters and row-level security on
// the `sample_sales` table. In the image the Dockerfile puts them in /app/samples; in a checkout they are next to app/.

import type { Dict } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import { ctx } from './books.js';

const LIVE = 'sample-sales';   // the one that refreshes
const isDir = (d: any) => { try { return fs.statSync(d).isDirectory(); } catch (e) { return false; } };
const dirOf = (...ds: string[]) => ds.find(isDir) || '';
const pagesDir = () => dirOf(path.join(ctx.ROOT, 'samples', 'static'), path.join(ctx.ROOT, '..', 'samples', 'dist'));
const packageDir = () => dirOf(path.join(ctx.ROOT, 'samples', 'sales-package'), path.join(ctx.ROOT, '..', 'samples', 'sales-package'));

/** The finished pages: [{ id: 'sample-…', title, file }]. */
function pages() {
  const d = pagesDir(); if (!d) return [];
  try {
    return JSON.parse(fs.readFileSync(path.join(d, 'manifest.json'), 'utf8')).map((m: Dict) => ({ id: 'sample-' + String(m.id).replace(/[^a-z0-9-]/g, ''),
      title: String(m.title || m.id), file: path.join(d, `${m.id}.html`) })).filter((m: Dict) => fs.existsSync(m.file));
  } catch (e) { return []; }
}
/** The package of the report that refreshes: { spec, files } as an upload would send it, or null when this image has none. */
function livePackage() {
  const d = packageDir(); if (!d || !fs.existsSync(path.join(d, 'spec.json'))) return null;
  const files: any[] = [];
  (function walk(rel) {
    for (const x of fs.readdirSync(path.join(d, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${x.name}` : x.name;
      if (x.isDirectory()) walk(r); else files.push({ path: r, content: fs.readFileSync(path.join(d, r), 'utf8') });
    }
  })('');
  return { spec: JSON.parse(files.find((f) => f.path === 'spec.json').content), files };
}

/** The sample table, and the model on it: without a model, Explore has nothing to open. */
const TABLE = 'sample_sales';
const MODEL = { name: 'Harbor Lane sales', description: 'Sales per month, store and category. Fictional data.', source: { conn: 'dixi', kind: 'table', schema: 'main', table: TABLE },
  columns: [{ name: 'month', label: 'Month', type: 'date' }, { name: 'region', label: 'Region', drill: 'store' }, { name: 'store', label: 'Store' }, { name: 'category', label: 'Category' },
    { name: 'revenue', label: 'Revenue', format: 'money' }, { name: 'orders', label: 'Orders' }, { name: 'shrinkage', label: 'Shrinkage', format: 'money' }],
  calcs: [{ name: 'Average order value', expr: 'SUM([Revenue]) / SUM([Orders])', format: 'money', status: 'approved', description: 'Revenue per order' }] };

export { LIVE, TABLE, MODEL, pages, livePackage };
