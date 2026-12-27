// cockpit-core/library.ts — which reports exist: uploaded ones, app-built ones, uploads waiting for Publish, Trash; and what an admin
// sets on one of them (name, memory cap).

import type { Dict, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import { mail } from '../lib/http-util.js';
import { ctx, books, writeJson, storeBook, externalFile, trashFile, pendingFile, titlesFile, heapsFile, reportsBookFile } from './books.js';
import { codeOf } from './labels.js';

function externalList() { return books.external.slice(); }
function setExternal(list: any) {
  const seen = new Set<any>();
  books.external = (list || [])
    .filter((e: Dict) => e && /^[a-z0-9][a-z0-9-]{0,38}$/.test(String(e.id || '')) && !seen.has(e.id) && seen.add(e.id))
    .map((e: Dict) => ({ id: String(e.id), title: String(e.title || e.id).slice(0, 120), note: String(e.note || '').slice(0, 200) }))
    .slice(0, 40);
  writeJson(externalFile(), books.external);
  return books.external;
}
/** Remove EXACTLY one entry from the external ledger. Re-read the ledger on the store before writing: the list in
 *  RAM may be older, and overwriting the whole ledger with an old copy deletes other people's reports
 *  (18.11.2026: activating one report's package wiped out a completely unrelated report). */
async function dropFromExternalBook(id: string) {
  const xa = await storeBook('external.json');
  const root = xa || books.external;
  return setExternal(root.filter((e: Dict) => e && e.id !== id));
}
/** Remove exactly one entry from the self-built reports ledger. */
async function dropFromReportsBook(id: string) {
  const xa = await storeBook('reports.json');
  return setReportsBook((xa || books.reportsBook).filter((e: Dict) => e && e.id !== id));
}
/** Edit one entry in the external ledger (name, note) without touching the other entries. */
async function editExternalBook(id: string, edit: Dict) {
  const xa = await storeBook('external.json');
  const root = xa || books.external;
  if (!root.some((e: Dict) => e && e.id === id)) return null;
  return setExternal(root.map((e: Dict) => (e.id === id ? Object.assign({}, e, edit) : e)));
}
/** Add / update one entry in the self-built reports ledger, also re-reading the store ledger first. */
async function addToReportsBook(entry: Dict) {
  const xa = await storeBook('reports.json');
  const root = xa || books.reportsBook;
  return setReportsBook(root.filter((e: Dict) => e && e.id !== entry.id).concat([entry]));
}
// ── Trash (14.12.2026) ───────────────────────────────────────────────────────
// Deleting a report moves it here instead of erasing it: its periods move to WORK/_trash/<id>, its book entry is kept
// in trash.json, and everything keyed by its id (access, row-level security rules, schedule, share links, code,
// versions) is simply left in place — so Restore brings the report back exactly as it was. Items older than
// TRASH_DAYS are erased for good. trash.json is in BOOKS so it survives deploys.
const TRASH_DAYS = 30;
const trashDir = (id: string) => path.join(ctx.WORK, '_trash', id);
function setTrash(list: any) { books.trash = (list || []).filter((x: Dict) => x && x.id).slice(-200); writeJson(trashFile(), books.trash); return books.trash; }
const inTrash = (id: string) => books.trash.some((x: Dict) => x.id === String(id || '').toLowerCase());
let trashCheckedAt = 0;
/** Erase items older than TRASH_DAYS — at most once an hour (called when the cockpit page loads). */
function emptyTrash() {
  if (Date.now() - trashCheckedAt < 3600000) return;
  trashCheckedAt = Date.now();
  const cutoff = Date.now() - TRASH_DAYS * 86400000;
  const expired = books.trash.filter((x: Dict) => x.at < cutoff);
  if (!expired.length) return;
  for (const x of expired) { try { fs.rmSync(trashDir(x.id), { recursive: true, force: true }); if (ctx.compare) ctx.compare.forget(x.id); if (ctx.assistant) ctx.assistant.forget(x.id); } catch (e) { /* ignore */ } }
  try { setTrash(books.trash.filter((x: Dict) => x.at >= cutoff)); } catch { return; }      // tried again in an hour
  console.log(`[cockpit] trash: erased ${expired.length} item(s) older than ${TRASH_DAYS} days`);
}
/** What this person sees in Trash: admins everything, owners what they owned. */
function trashOf(user: User) {
  const e = mail(user && user.email);
  const ad = ctx.isAdmin(user);
  return books.trash.filter((x: Dict) => ad || (x.chu || []).map(mail).includes(e)).map((x: Dict) => ({
    id: x.id, ma: codeOf(x.id), title: x.title, loai: 'report', by: x.by, at: x.at,
    conLai: Math.max(0, Math.ceil((x.at + TRASH_DAYS * 86400000 - Date.now()) / 86400000)),
  })).sort((a: Dict, b: Dict) => b.at - a.at);
}
const HEAP_SAN = 256;
function setHeap(id: string, mb: number) {
  if (mb) books.heaps[id] = mb; else delete books.heaps[id];
  writeJson(heapsFile(), books.heaps);
}
function setTitle(id: string, name: string) {
  if (name) books.titles[id] = name; else delete books.titles[id];
  writeJson(titlesFile(), books.titles);
}
function setPending(id: string, entry: any) {
  if (entry) books.pendingPkg[id] = entry; else delete books.pendingPkg[id];
  writeJson(pendingFile(), books.pendingPkg);
}
function reportsBookList() { return books.reportsBook.slice(); }
function setReportsBook(list: any) {
  const seen = new Set<any>();
  books.reportsBook = (list || [])
    .filter((e: Dict) => e && /^[a-z0-9][a-z0-9-]{0,38}$/.test(String(e.id || '')) && !seen.has(e.id) && seen.add(e.id))
    .map((e: Dict) => ({ id: String(e.id), title: String(e.title || e.id).slice(0, 120), version: String(e.version || 'v1'), heapMb: Number(e.heapMb) || 0 }))
    .slice(0, 40);
  writeJson(reportsBookFile(), books.reportsBook);
  return books.reportsBook;
}

export {
  externalList, setExternal, dropFromExternalBook, dropFromReportsBook, editExternalBook, addToReportsBook, reportsBookList, setReportsBook,
  TRASH_DAYS, trashDir, setTrash, inTrash, emptyTrash, trashOf, HEAP_SAN, setHeap, setPending, setTitle,
};
