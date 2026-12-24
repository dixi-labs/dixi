// atomic.ts: replace a file in one step. The new text goes to a temporary file next to it, which is then renamed over the
// old one. Writing straight onto the file empties it first, so a full disk or a crash at that moment left an empty ledger
// (grants, owners, schedules) and the next start read it as «nothing set».

import fs = require('node:fs');
import path = require('node:path');

function writeFile(f: any, text: any, opts?: any) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;                 // «.tmp» files are left out of backups (backup.js)
  try {
    fs.writeFileSync(tmp, text, opts || 'utf8');
    fs.renameSync(tmp, f);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (x) { /* never created */ }
    throw e;
  }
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
