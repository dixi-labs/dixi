// pbip.ts — a Power BI project (.pbip: File → Save as → Power BI project) as the files of its folder → what Dixi keeps of it (fit.ts).
//
// A project can hold a full copy of the data (.pbi/cache.abf). The browser sends only the texts that describe the report (the list
// is WANTED below, and compare.client.ts asks for the same ones); anything else that arrives is dropped here, unread.

import type { Dict } from '../types/core.js';
import path = require('node:path');
import T = require('./tmdl.js');
import P = require('./pages.js');
import F = require('./fit.js');

const MAX_FILES = 6000, MAX_TEXT = 24 * 1048576, MAX_PARTS = 5000, MAX_CHARTS = 3000, MAX_KEPT = 8 * 1048576;
const WANTED = /(^|\/)(definition\.pbir|model\.bim|report\.json|reportExtensions\.json|pages\.json|page\.json|visual\.json|[^/]+\.bookmark\.json|[^/]+\.tmdl)$/i;
const UNWANTED = /(^|\/)(\.pbi|StaticResources|CustomVisuals|DAXQueries|TMDLScripts|cultures|perspectives|\.git)\//i;
const fail = (m: string) => Object.assign(new Error(m), { user: true, code: 422 });
const json = (t: string | undefined, what: string): any => { if (t === undefined) return null; try { return JSON.parse(t.replace(/^\uFEFF/, '')); } catch { throw fail(`${what} is not valid JSON. Save the project again in Power BI Desktop.`); } };

/** → { names of the reports in the project, old: the chosen one } ; `want`: which report, when there are several. */
function read(given: Dict, want?: string): { reports: string[]; old: F.Old | null } {
  const files = new Map<string, string>(); let size = 0;
  if (!given || typeof given !== 'object' || Array.isArray(given)) throw fail('Select the folder of the project.');
  for (const [raw, t] of Object.entries(given)) {
    const p = path.posix.normalize('/' + raw.replace(/\\/g, '/')).slice(1);                   // the paths are only names here: nothing is read from or written to them
    if (typeof t !== 'string' || !WANTED.test(p) || UNWANTED.test(p)) continue;
    size += t.length; files.set(p, t);
    if (files.size > MAX_FILES || size > MAX_TEXT) throw fail('This project is too large to check.');
  }
  const dirs = [...files.keys()].filter((p) => /(^|\/)definition\.pbir$/i.test(p)).map((p) => p.slice(0, -'definition.pbir'.length)).sort();
  if (!dirs.length) throw fail('No report was found. In Power BI Desktop: File → Save as → Power BI project (.pbip), then select the folder it was saved in.');
  const nameOf = (d: string) => path.posix.basename(d.replace(/\/$/, '') || 'Report').replace(/\.Report$/i, '').slice(0, 120), reports = dirs.map(nameOf);
  if (want === undefined && dirs.length > 1) return { reports, old: null };
  const n = want === undefined ? 0 : reports.indexOf(want); if (n < 0) throw fail('This report is not in the project.');
  const dir = dirs[n], under = (d: string) => [...files].filter(([p]) => p.toLowerCase().startsWith(d.toLowerCase())).map(([p, t]): [string, string] => [p.slice(d.length), t]);

  const inReport = under(dir), def = inReport.filter(([p]) => p.startsWith('definition/')), one = inReport.find(([p]) => p === 'report.json');
  const report = def.some(([p]) => p.endsWith('/page.json')) ? P.fromFolder(Object.fromEntries(def.filter(([p]) => p.endsWith('.json')).map(([p, t]) => [p.slice('definition/'.length), json(t, p)]))) : one ? P.fromOne(json(one[1], 'report.json') || {}) : null;
  if (!report) throw fail('The pages of this report are missing from the project. Save it again in Power BI Desktop.');

  // The model is a folder next to the report, or it lives in the Power BI service and only its address is here.
  const ref = (json(files.get(dir + 'definition.pbir'), 'definition.pbir') || {}).datasetReference || {}, by = ref.byPath && ref.byPath.path ? path.posix.join(dir, String(ref.byPath.path).replace(/\\/g, '/')).replace(/\/?$/, '/') : '';
  const inModel = by ? under(by) : [], bim = inModel.find(([p]) => p.toLowerCase() === 'model.bim'), tmdl = inModel.filter(([p]) => /^definition\/.*\.tmdl$/i.test(p));
  if (by && !bim && !tmdl.length) throw fail(`The report uses the model "${path.posix.basename(by)}", which is not in this folder. Select the folder that holds both.`);
  const model = bim ? T.fromBim(json(bim[1], 'model.bim') || {}) : tmdl.length ? T.fromTmdl(tmdl.map(([, t]) => t)) : null;
  const old = F.build(reports[n], model, report);
  if (old.parts.length > MAX_PARTS || old.pages.reduce((k, p) => k + p.charts.length, 0) > MAX_CHARTS || JSON.stringify(old).length > MAX_KEPT) throw fail('This project is too large to check.');
  return { reports, old };
}

export { read, WANTED, UNWANTED };
