// cockpit-core/items.ts — what an item of the Library is: a report (read) or an app (used), its topic, the look of an app, and where its numbers come from.

import type { Dict } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import type { DataKind, ItemType } from '../types/items.js';
import { ctx, books, writeJson, itemsFile, cleanTopic } from './books.js';
import { baseIdOf } from './labels.js';
import { ICONS, COLORS } from '../lib/appicons.js';
import appspec = require('../reports/appspec.js');
import appnet = require('../lib/appnet.js');
import detail = require('../query/detail.js');
import { specOf, activePath, activePeriod, resolveKey, isClosed } from './periods.js';
import { scheduleOf } from './schedule.js';
import { activateVersion, closedVersion, packageOf, pkgDirFor } from './packages.js';

const TYPES: ItemType[] = ['report', 'app'];
/** What of a package (spec.json: type, icon, color) counts when it takes the place of `before` (null = there was none). Something a person chose
 *  in Dixi stays, unless the package now says something else than it did before. Without queries there is nothing to read: always an app. */
function saysOf(g: string, spec: Dict | null, before: Dict | null) {
  const out: Dict = {}, had = books.items[g] || {};
  if (!spec) return out;
  for (const k of ['type', 'icon', 'color']) if (spec[k] !== undefined && (before ? spec[k] !== before[k] : had[k] === undefined)) out[k] = spec[k];
  if (appspec.noQueries(spec)) out.type = 'app';
  return out;
}
/** A draft shows what the item will be once it is published. */
function entry(id: string): Dict {
  const g = baseIdOf(id), had = books.items[g] || {};
  return g === id ? had : Object.assign({}, had, saysOf(g, specOf(id), specOf(g)));
}
/** Every publish and every way back goes through here: the version is put in use, and what it says about the item with it. → error text or null */
async function publishVersion(id: string, v: string, by: any) {
  const r = ctx.REPORTS.find((x: Dict) => x.id === id);
  let before: Dict | null = null;
  try { if (path.resolve(packageOf(r)) !== path.resolve(pkgDirFor(id, v))) before = specOf(id); } catch { /* new, or an uploaded file until now */ }
  const error = await activateVersion(id, v, by); if (error) return error;
  const says = saysOf(baseIdOf(id), specOf(id), before);
  if (says.color === ownColor(id)) says.color = '';
  if (Object.keys(says).length) save(id, says);
  return null;
}
const typeOf = (id: string): ItemType => (entry(id).type === 'app' ? 'app' : 'report');
const topicOf = (id: string): string => entry(id).topic || '';
/** The icon of an app, '' = the first letter of its name. */
const iconOf = (id: string): string => (Object.hasOwn(ICONS, entry(id).icon || '') ? entry(id).icon : '');
/** The color of an app. Until somebody chooses one it follows from the id, so it is the same for everybody and after every restart. */
function ownColor(id: string): string {
  let n = 0; for (const c of baseIdOf(id)) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return Object.keys(COLORS)[n % Object.keys(COLORS).length];
}
const colorOf = (id: string): string => (Object.hasOwn(COLORS, entry(id).color || '') ? entry(id).color : ownColor(id));

/** Where the numbers come from (types/items.ts). The one place that decides it: the list, Manage, Health, the workspace page
 *  and the Excel export all ask here. A finished file somebody uploaded as an app is taken as one without data. */
function dataOf(id: string): DataKind {
  const r = ctx.REPORTS.find((x: Dict) => x.id === id), app = typeOf(id) === 'app';
  if (!r || r.external) return app ? 'none' : 'manual';
  const spec = specOf(id);                                       // null = the package is not on this disk: nothing is known, so it is not «none»
  if (appspec.noQueries(spec)) return 'none';
  if (spec && ctx.live && ctx.live.hasDirect(spec)) return 'live';
  return scheduleOf(baseIdOf(id)).enabled ? 'scheduled' : 'manual';
}

function save(id: string, change: Dict) {
  const g = baseIdOf(id), next = Object.assign({}, entry(id), { type: typeOf(id) }, change);
  for (const k of ['topic', 'icon', 'color']) if (!next[k]) delete next[k];
  if (!(next.hosts || []).length) delete next.hosts;
  books.items = Object.assign({}, books.items, { [g]: next });
  writeJson(itemsFile(), books.items);
}
const setType = (id: string, type: ItemType) => save(id, { type });
/** Only what differs from the look it has by itself is written down. */
const setLook = (id: string, icon: string, color: string) => save(id, { icon, color: color === ownColor(id) ? '' : color });
/** The addresses an admin allowed for this item (lib/appnet.ts). Only that list decides: a package cannot ask for one by itself. */
const hostsOf = (id: string): string[] => appnet.clean(entry(id).hosts || []).hosts;
const setHosts = (id: string, hosts: string[]) => save(id, { hosts });
/** May this page only talk to the addresses an admin allowed? Every app, every draft, what an AI or a token sent (closedVersion), and
 *  a report with a detail table, which can ask for rows that are not in its file.
 *  `period` as in the address of the report, '' = the copy everybody sees. */
const closed = (id: string, period?: any): boolean => id !== baseIdOf(id) || typeOf(id) === 'app' || isClosed(id, resolveKey(id, period)) || detail.has(specOf(id));
/** What the browser is told about the page, '' = nothing. */
const netPolicy = (id: string, period?: any): string => (closed(id, period) ? appnet.policy(hostsOf(id)) : '');
/** The page somebody wrote, without data: of a package its builder, of an uploaded file the file. '' = Dixi draws the page, or it cannot be read.
 *  Not the finished report: that one has the tags Dixi adds, and may be 40 MB. */
function pageText(id: string): string {
  const r = ctx.REPORTS.find((x: Dict) => x.id === id), read = (f: string) => (f && fs.statSync(f).size <= 16 * 1048576 ? fs.readFileSync(f, 'utf8') : '');
  try {
    if (!r) return '';
    if (r.external || !r.dir) return read(activePath(id));
    const spec = specOf(id);
    return spec && spec.builder && !spec.page ? read(path.join(packageOf(r), path.normalize(spec.builder))) : '';
  } catch { return ''; }
}
/** The addresses the page uses and nobody allowed. `closed`: they do not work now. `later`: nor will they once this draft is published. */
function outsideOf(id: string): { addresses: string[]; closed: boolean; later: boolean } {
  const g = baseIdOf(id), draft = id !== g;
  return { addresses: appnet.blocked(pageText(id), hostsOf(id)), closed: closed(id, activePeriod(id)),
    later: typeOf(id) === 'app' || detail.has(specOf(id)) || (draft ? closedVersion(g, (books.pendingPkg[g] || {} as Dict).v) : closedVersion(g)) };
}
/** The same for files that are about to be sent, for the answer to the sender. */
const outsideIn = (id: string, files: Dict[]): string[] => appnet.blocked(files.filter((f) => String(f.path).startsWith('builder/')).map((f) => f.content).join('\n'), hostsOf(id));
/** «sales» typed where others say «Sales» is the same topic: the spelling in use wins. */
function setTopic(id: string, text: any) {
  const topic = cleanTopic(text), g = baseIdOf(id);
  const used = Object.keys(books.items).filter((k) => k !== g).map((k) => books.items[k].topic || '').find((t) => t.toLowerCase() === topic.toLowerCase());
  save(id, { topic: topic && used ? used : topic });
}
/** Give a topic another name on every item, or take it away (to = ''). → how many items had it */
function renameTopic(from: string, to: any) {
  const ids = Object.keys(books.items).filter((k) => books.items[k].topic === from), topic = cleanTopic(to);
  if (!ids.length) return 0;
  const next = Object.assign({}, books.items);
  for (const k of ids) { next[k] = Object.assign({}, next[k], { topic }); if (!topic) delete next[k].topic; }
  books.items = next;
  writeJson(itemsFile(), books.items);
  return ids.length;
}

export { TYPES, ICONS, COLORS, typeOf, topicOf, iconOf, colorOf, dataOf, setType, setTopic, setLook, renameTopic, hostsOf, setHosts, netPolicy, outsideOf, outsideIn, publishVersion };
