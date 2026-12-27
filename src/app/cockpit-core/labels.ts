// cockpit-core/labels.ts — the display code readers see next to a report's name (A001). Its type and topic are in items.ts.

import { ctx, books, writeJson, codesFile } from './books.js';

/** A name typed by somebody, made safe to print anywhere in a page. */
const cleanName = (s: any) => String(s || '').replace(/[<>&"'`]/g, '').trim();

// ── Display codes ────────────────────────────────────────────────────────────
// A report's technical key is `id`: it is in the /r/<id> path, it is the folder name
// on the store, and it is the key of eight ledgers. Changing it means moving the store, and every link already sent
// dies. So the code readers see (A001, A002…) lives in its own ledger: change it freely, it
// touches nothing. If unset, the id in upper case is used — works right away, no migration step.
const CODE_RE = /^[A-Z][A-Z0-9-]{0,11}$/;
const baseIdOf = (id: string) => String(id || '').replace(/-preview$/, '');   // a preview uses the original report's code
function codeOf(id: string) { return books.codes[baseIdOf(id)] || baseIdOf(id).toUpperCase(); }
/** Does display code `m` belong to ANOTHER report? Returns that report's technical key, or ''. */
function codeInUse(m: string) {
  const M = String(m || '').toUpperCase();
  if (!M) return '';
  for (const r of (ctx.REPORTS || [])) {
    if (baseIdOf(r.id) === baseIdOf(m)) continue;
    if (codeOf(r.id).toUpperCase() === M) return baseIdOf(r.id);
  }
  return '';
}
function setCode(id: string, m: any) {
  if (m) books.codes[baseIdOf(id)] = m; else delete books.codes[baseIdOf(id)];
  writeJson(codesFile(), books.codes);
}
/** Next free code for a prefix: with A001 A002 taken it returns A003. */
function nextCode(prefix: string) {
  const taken = new Set(Object.keys(books.codes).map((k) => books.codes[k]));
  for (let i = 1; i <= 999; i++) {
    const m = prefix + String(i).padStart(3, '0');
    if (!taken.has(m)) return m;
  }
  return '';
}
/** Reports added at runtime need a code too, otherwise the list mixes A001 with
 *  upper-cased technical keys. Runs every time the cockpit opens but only writes the ledger when something is new.
 *  Do NOT call it in init: init runs before the store ledgers are loaded, assigning there would overwrite
 *  codes users have set. */
function assignMissingCodes() {
  let changed = false;
  for (const r of ctx.REPORTS || []) {
    const g = baseIdOf(r.id);
    if (books.codes[g]) continue;
    const m = nextCode('A');
    if (!m) break;
    books.codes[g] = m;
    changed = true;
  }
  if (changed) try { writeJson(codesFile(), books.codes); } catch { /* the next page load gives the codes again */ }
}

export { cleanName, CODE_RE, baseIdOf, codeOf, codeInUse, setCode, assignMissingCodes };
