// cockpit-core/access-log.ts — who changed access, and when: reports, groups and admins (Access → History).
//
// The ledgers (grants.json, groups.json, admins.json) keep only the state of now. This file keeps what happened, one line per change in
// access-log.jsonl. Lines are only ever added; nothing reads it to decide who may open something. It begins on the day this version is
// installed. Share links and row rules are not written here: their own books already say who did what, and history() joins the three.

import type { Grant } from '../types/access.js';
import type { Dict } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import { mail } from '../lib/http-util.js';
import { books, ctx } from './books.js';

const ROLES: Dict = { xem: 'Viewer', sua: 'Editor', chu: 'Report owner' };
const file = () => path.join(books.DATA, 'access-log.jsonl');
const TAIL = 4e6;            // the page reads the end of the file: about 20,000 changes

/** The change itself is saved already: a full disk must not turn it into an error, only the line of the history is missing. */
function logAccess(by: any, kind: 'access' | 'group' | 'admin', text: string, report?: string) {
  const line = { at: Date.now(), by: mail(by) || 'system', kind, text: text.slice(0, 600), ...(report ? { report, name: ctx.reportName ? ctx.reportName(report) : report } : {}) };
  try { fs.appendFileSync(file(), JSON.stringify(line) + '\n', { mode: 0o600 }); } catch (e) { console.log(`[access] the history was not written: ${(e as Error).message}`); }
}
function written(): Dict[] {
  let text = '';
  try {
    const size = fs.statSync(file()).size, from = Math.max(0, size - TAIL), fd = fs.openSync(file(), 'r');
    try { const buf = Buffer.alloc(size - from); fs.readSync(fd, buf, 0, buf.length, from); text = buf.toString('utf8'); } finally { fs.closeSync(fd); }
    if (from) text = text.slice(text.indexOf('\n') + 1);
  } catch { return []; }     // no change yet
  const out: Dict[] = [];
  for (const l of text.split('\n')) if (l) try { out.push(JSON.parse(l)); } catch { /* cut off by a crash */ }
  return out;
}

/** What one save of an access list changed, one line per person or group. */
function logGrants(id: string, before: Grant[], after: Grant[], by: any) {
  const key = (g: Grant) => `${g.kieu}:${mail(g.id)}`, was = new Map(before.map((g) => [key(g), g])), is = new Map(after.map((g) => [key(g), g]));
  const who = (g: Grant) => (g.kieu === 'nhom' ? `the group ${(books.groupBook[g.id] || {} as Dict).ten || g.id}` : g.id), till = (g: Grant) => (g.den ? ` until ${g.den.split('-').reverse().join('/')}` : '');
  for (const [k, g] of is) {
    const o = was.get(k);
    if (g.kieu === 'all') { if (!o) logAccess(by, 'access', 'opened it to everyone', id); continue; }
    if (!o) logAccess(by, 'access', `gave ${who(g)} access as ${ROLES[g.vai]}${till(g)}`, id);
    else if (o.vai !== g.vai || (o.den || '') !== (g.den || '')) logAccess(by, 'access', `changed ${who(g)} from ${ROLES[o.vai]}${till(o)} to ${ROLES[g.vai]}${till(g)}`, id);
  }
  for (const [k, o] of was) if (!is.has(k)) logAccess(by, 'access', o.kieu === 'all' ? 'closed it to everyone' : `removed ${who(o)} (${ROLES[o.vai]}${till(o)})`, id);
}
const names = (es: string[]) => es.slice(0, 10).join(', ') + (es.length > 10 ? ` and ${es.length - 10} more` : '');
function logGroup(before: Dict | null, after: Dict | null, by: any) {
  const size = (g: Dict) => (g.loai === 'quyTac' ? `all addresses at @${g.duoi}` : `${(g.emails || []).length} member${(g.emails || []).length === 1 ? '' : 's'}`);
  if (!after) return logAccess(by, 'group', `deleted the group ${before!.ten}`);
  if (!before) return logAccess(by, 'group', `created the group ${after.ten}: ${size(after)}`);
  const a = (before.emails || []).map(mail), b = (after.emails || []).map(mail), added = b.filter((e: string) => !a.includes(e)), gone = a.filter((e: string) => !b.includes(e));
  const what = [before.ten !== after.ten ? `renamed from ${before.ten}` : '', before.loai !== after.loai || before.duoi !== after.duoi ? `now ${size(after)}` : '', added.length ? `added ${names(added)}` : '', gone.length ? `removed ${names(gone)}` : ''].filter(Boolean);
  if (what.length) logAccess(by, 'group', `changed the group ${after.ten}: ${what.join('; ')}`);
}

const PAGE = 100;
/** Newest first. `mine` = null for an admin; for a report owner the reports they own: the access and the links of those, nothing else. */
function history(o: { mine: Set<string> | null, kind?: string, before?: number }) {
  const seen = (x: Dict) => !o.mine || (!!x.report && o.mine.has(x.report)), before = Number(o.before) || Infinity;
  const all = written().concat(ctx.shareHistory ? ctx.shareHistory() : [], o.mine || !ctx.rowHistory ? [] : ctx.rowHistory())
    .filter((x) => seen(x) && (!o.kind || x.kind === o.kind) && x.at < before).sort((a, b) => b.at - a.at);
  let n = PAGE; while (n < all.length && all[n].at === all[n - 1].at) n++;      // one save, several lines: never cut in two
  return { rows: all.slice(0, n).map((x) => (x.report && ctx.reportName ? Object.assign({}, x, { name: ctx.reportName(x.report) || x.name || x.report }) : x)), more: all.length > n };
}
export { logAccess, logGrants, logGroup, history };
