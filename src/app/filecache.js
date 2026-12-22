// filecache.js: read a small JSON file again only when it changed. The cockpit asks for the same few hundred files (birth
// record of every version, package declarations, check results) for every open page every 10 seconds; reading and parsing
// them each time was most of the work of a busy server.
//
//   filecache.json(file) → the parsed content, or null when the file is missing or damaged
//
// The answer is SHARED between callers: never change it. Whoever edits a file reads it with fs, changes it and writes it back.
'use strict';
const fs = require('fs');

const MAX = 20000;            // entries; past that everything is forgotten and read once more
const JUST_WRITTEN = 100;     // ms: a file this new could change again within one tick of its clock, so it is not kept yet
const kept = new Map();       // file → { mt, ct, size, ino, value }

function json(file) {
  let st;
  try { st = fs.statSync(file); } catch { kept.delete(file); return null; }
  const k = kept.get(file);
  if (k && k.mt === st.mtimeMs && k.ct === st.ctimeMs && k.size === st.size && k.ino === st.ino) return k.value;
  let value = null;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { /* damaged = nothing to read */ }
  if (Date.now() - Math.max(st.mtimeMs, st.ctimeMs) < JUST_WRITTEN) { kept.delete(file); return value; }
  if (kept.size >= MAX) kept.clear();
  kept.set(file, { mt: st.mtimeMs, ct: st.ctimeMs, size: st.size, ino: st.ino, value });
  return value;
}

module.exports = { json };
