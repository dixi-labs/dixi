// ledger.ts: the one way to read and save a ledger, a JSON file Dixi cannot work without (access, connections, metrics, links…).
//
//   load(file)              → what it holds, undefined when there is none
//   save(file, text, opts)  → writes it, or throws an error whose text people may read. Never «saved» when it is not
//   issues()                → what went wrong, for System → Health
//
// Next to each ledger lies <file>.bak, the same text as the last save. A ledger that cannot be read is never replaced: it is put
// aside as <file>.damaged-<time>, and the copy takes its place. Before 27.12.2026 such a ledger was read as «nothing set» without
// a word, and the next save wrote over what was left of it.

import type { Dict } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import atomic = require('./atomic.js');

const copyOf = (file: string) => file + '.bak';
const problems = new Map<string, Dict>();      // «write:<file>» or «read:<file>» → what happened
const compared = new Set<string>();            // files whose copy was compared with them since the start
const closed = new Map<string, string>();      // files that are there and cannot be opened or put aside: not written over

const parse = (text: string) => JSON.parse(text.replace(/^\uFEFF/, ''));
const reason = (e: any) => (['ENOSPC', 'EDQUOT'].includes(e && e.code) ? 'the storage is full' : String((e && (e.code || e.message)) || e));

/** The copy is a help: when it cannot be written the save still counts, but an old copy must not stay behind. */
function keepCopy(file: string, text: string, mode?: number) {
  try { atomic.writeFile(copyOf(file), text, { mode, quick: true }); }
  catch (e) {
    console.log(`[ledger] no copy of ${path.basename(file)}: ${reason(e)}`);
    try { fs.unlinkSync(copyOf(file)); } catch { /* there was none */ }
  }
}

function read(file: string): { value: any, from: 'file' | 'none' | 'copy' | 'lost' } {
  let text = '', mode: number | undefined;
  try { text = fs.readFileSync(file, 'utf8'); mode = fs.statSync(file).mode & 0o777; }
  catch (e) { return e.code === 'ENOENT' && !fs.existsSync(copyOf(file)) ? { value: undefined, from: 'none' } : recover(file, e); }
  let value: any;
  try { value = parse(text); } catch (e) { return recover(file, e); }
  closed.delete(file);
  if (!compared.has(file)) {                   // the first read: a file put back from a backup has the copy of another day next to it
    compared.add(file);
    let copy: any = null; try { copy = fs.readFileSync(copyOf(file), 'utf8'); } catch { /* none yet */ }
    if (copy !== text) keepCopy(file, text, mode);
  }
  return { value: value === null ? undefined : value, from: 'file' };
}
const load = (file: string) => read(file).value;

function recover(file: string, e: any): { value: any, from: 'copy' | 'lost' } {
  const name = path.basename(file), gone = e.code === 'ENOENT';
  let aside = '';
  if (!gone && e instanceof SyntaxError) {
    aside = `${file}.damaged-${Date.now()}`;
    try { fs.renameSync(file, aside); } catch (x) { aside = ''; closed.set(file, reason(x)); }
  } else if (!gone) closed.set(file, reason(e));       // it may be whole: only its permissions or the disk are in the way
  let value: any, found = false;
  try {
    const text = fs.readFileSync(copyOf(file), 'utf8');
    value = parse(text); found = true;
    if (!closed.has(file)) atomic.writeFile(file, text, { mode: fs.statSync(copyOf(file)).mode & 0o777 });
  } catch (x) { if (found) console.log(`[ledger] ${name} could not be put back from its copy: ${reason(x)}`); }
  const what = gone ? 'was missing' : closed.has(file) ? `could not be opened (${closed.get(file)})` : 'was damaged';
  problems.set(`read:${file}`, { at: Date.now(), found, what, aside: aside && path.basename(aside) });
  console.log(`[ledger] ${name} ${what}; ${found ? 'using the copy of the last save' : 'there is no copy of it'}${aside ? `; the damaged file is ${path.basename(aside)}` : ''}`);
  return { value: value === null ? undefined : value, from: found ? 'copy' : 'lost' };
}

/** opts: mode · undo = puts the memory back to what the disk holds, called when the save fails · log = a record of what happened
 *  (opens, runs), written often: not forced onto the disk and without a copy. */
function save(file: string, text: string, opts: { mode?: number, undo?: () => void, log?: boolean } = {}) {
  try {
    if (closed.has(file)) throw new Error(`it could not be read before: ${closed.get(file)}`);
    atomic.writeFile(file, text, { mode: opts.mode, quick: opts.log });
  } catch (e) {
    console.log(`[ledger] could not write ${file}: ${e.message}`);
    problems.set(`write:${file}`, { at: Date.now(), what: reason(e) });
    if (opts.undo) try { opts.undo(); } catch (x) { console.log(`[ledger] ${path.basename(file)}: ${x.message}`); }
    // user, code, status: how the modules with addresses of their own tell a message for people from a fault in the code.
    throw Object.assign(new Error(reason(e) === 'the storage is full' ? 'The change was not saved: the storage is full. Ask an admin to make room, then try again.'
      : `The change was not saved: ${path.basename(file)} cannot be written (${reason(e)}). Ask an admin to check the data folder, then try again.`), { user: true, code: 507, status: 507 });
  }
  problems.delete(`write:${file}`);
  if (!opts.log) keepCopy(file, text, opts.mode);
}

/** What was saved last, without repairing anything: for putting the memory back after a failed save. Throws when it cannot say. */
function onDisk(file: string) {
  try { return parse(fs.readFileSync(file, 'utf8')); }
  catch (e) {
    try { return parse(fs.readFileSync(copyOf(file), 'utf8')); } catch { if (e.code === 'ENOENT') return undefined; throw e; }
  }
}

/** Ledgers put aside before this start: Health keeps naming them for a month, or until somebody deletes the file. */
const KEEP_NAMING_MS = 30 * 86400000;
function look(dir: string) {
  let names: string[] = []; try { names = fs.readdirSync(dir); } catch { return; }
  for (const n of names) {
    const m = /^(.+)\.damaged-(\d{13})$/.exec(n); if (!m || Date.now() - Number(m[2]) > KEEP_NAMING_MS) continue;
    const key = `read:${path.join(dir, m[1])}`;
    if (!problems.has(key)) problems.set(key, { at: Number(m[2]), found: null, what: 'was damaged', aside: n });
  }
}

function issues() {
  return [...problems].map(([key, p]) => {
    const file = path.basename(key.slice(key.indexOf(':') + 1));
    if (key.startsWith('write:')) return { key: `ledger:write:${file}`, sev: 'error', kind: 'storage', action: 'none', at: p.at, title: 'Changes are not being saved',
      detail: `Dixi could not write ${file}: ${p.what}. People who change it see an error. This disappears after the next successful save.` };
    return { key: `ledger:read:${file}:${p.at}`, sev: p.found === false ? 'error' : 'warn', kind: 'storage', action: 'none', at: p.at, title: `The file ${file} ${p.what}`,
      detail: (p.found ? 'Dixi uses the copy of the last save, so nothing should be missing. Check the disk of the server.'
        : p.found === false ? 'There was no copy of it, so its settings are missing. Restore this file from a backup (Settings → Backups), then restart Dixi.'
          : 'This was found at an earlier start. If settings are missing, restore this file from a backup (Settings → Backups).')
        + (p.aside ? ` The damaged file is kept as ${p.aside}.` : '') };
  });
}

export { read, load, save, onDisk, look, issues };
