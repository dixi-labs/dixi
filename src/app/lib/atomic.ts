// atomic.ts: replace a file in one step. The new text goes to a temporary file next to it, which is then renamed over the
// old one. Writing straight onto the file empties it first, so a full disk or a crash at that moment left an empty ledger
// (grants, owners, schedules) and the next start read it as «nothing set».

import fs = require('node:fs');
import path = require('node:path');

/** opts: mode, and `quick` for what is written all the time and may lose its last seconds. Everything else is forced onto the disk
 *  before the rename: otherwise a power cut could leave the new name with none of the new text. */
function writeFile(f: any, text: any, opts?: any) {
  const { quick, ...how } = opts || {};
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;                 // «.tmp» files are left out of backups (backup.js)
  try {
    fs.writeFileSync(tmp, text, { encoding: 'utf8', flush: !quick, ...how });
    rename(tmp, f);
    if (!quick) flushFolder(path.dirname(f));
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (x) { /* never created */ }
    throw e;
  }
}

/** On Windows a virus scanner may hold the old file for a moment: try again for at most a second. */
function rename(from: string, to: string) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); }
    catch (e) {
      if (process.platform !== 'win32' || i >= 40 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}
/** The new name is part of the folder. Windows cannot do this, some network disks refuse it: the text itself is safe already. */
function flushFolder(dir: string) {
  if (process.platform === 'win32') return;
  let fd: any = null;
  try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); } catch { /* see above */ } finally { if (fd !== null) try { fs.closeSync(fd); } catch { /* ignore */ } }
}

/** Remove a folder another process may still be writing into (a filtered view built in the background). One pass deletes what
 *  it listed, then the folder refuses to go (ENOTEMPTY) because a new file appeared; `maxRetries` of fs.rmSync only repeats the
 *  last step, so go through the whole folder again, for at most about a second. */
function removeDir(dir: any) {
  for (let i = 0; ; i++) {
    try { return fs.rmSync(dir, { recursive: true, force: true }); }
    catch (e) {
      if (i >= 40 || !['ENOTEMPTY', 'EBUSY', 'EPERM'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}

export { writeFile, removeDir };
