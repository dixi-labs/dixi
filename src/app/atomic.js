// atomic.js: replace a file in one step. The new text goes to a temporary file next to it, which is then renamed over the
// old one. Writing straight onto the file empties it first, so a full disk or a crash at that moment left an empty ledger
// (grants, owners, schedules) and the next start read it as «nothing set».
'use strict';
const fs = require('fs');
const path = require('path');

function writeFile(f, text, opts) {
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

module.exports = { writeFile };
