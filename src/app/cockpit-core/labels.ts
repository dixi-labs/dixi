// cockpit-core/labels.ts — what readers see next to a report's name: its display code (A001) and its kind (Report, Dashboard…).

import type { Dict } from '../types/core.js';
import { ctx, books, writeJson, KIND_ID_RE, LETTER_TO_ID, kindSlug, codesFile, kindsFile, kindOfFile } from './books.js';

/** A name typed by somebody, made safe to print anywhere in a page. */
const cleanName = (s: any) => String(s || '').replace(/[<>&"'`]/g, '').trim();
function setKind(id: string, name: string) {
  const i2 = KIND_ID_RE.test(String(id || '')) ? String(id) : kindSlug(id || name);
  if (!i2) return 'Kind name must contain at least one letter or digit.';
  const t2 = String(name || '').trim().slice(0, 24);
  if (t2) books.kindBook[i2] = t2;
  else {
    delete books.kindBook[i2];
    for (const k of Object.keys(books.kindOfBook)) if (books.kindOfBook[k] === i2) delete books.kindOfBook[k];   // leave no orphan tags
    writeJson(kindOfFile(), books.kindOfBook);
  }
  writeJson(kindsFile(), books.kindBook);
  return null;
}
/** A report's tag: the manual one if set; otherwise inferred from the first letter of the code, exactly as
 *  before — so the screen does not change until someone tags it by hand. */
function kindOfReport(id: string) {
  const g = baseIdOf(id);
  if (books.kindOfBook[g] && books.kindBook[books.kindOfBook[g]]) return books.kindOfBook[g];
  const ch = String(codeOf(g) || '').toUpperCase().charAt(0);
  const guessed = LETTER_TO_ID[ch];
  return guessed && books.kindBook[guessed] ? guessed : '';
}
function setReportKind(id: string, kind: any) {
  const g = baseIdOf(id);
  const l = String(kind || '').trim();
  if (l && !books.kindBook[l]) return `There is no kind “${l}” in the list.`;
  if (l) books.kindOfBook[g] = l; else delete books.kindOfBook[g];
  writeJson(kindOfFile(), books.kindOfBook);
  return null;
}
/** Which reports carry this kind — deleting a kind in use removes their tag. */
function useCount(kindId: string) {
  return ctx.REPORTS.filter((r: Dict) => !r.preview && kindOfReport(r.id) === String(kindId)).map((r: Dict) => codeOf(r.id));
}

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
  if (changed) writeJson(codesFile(), books.codes);
}

export { cleanName, setKind, kindOfReport, setReportKind, useCount, CODE_RE, baseIdOf, codeOf, codeInUse, setCode, assignMissingCodes };
