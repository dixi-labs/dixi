// datamodel.ts — answers "what data is in this report".
//
// Two entry points, two DIFFERENT levels of certainty — the UI must say which one:
//
//   1. scanJsonDir(dir)  ← at BUILD time, CERTAIN.
//      The JSON files produced by the queries are still on disk, so we can read the exact dataset
//      names, exact row counts, exact column lists, and the `meta` block (Databricks source,
//      formulas, date window) that the query itself declared.
//      ⚠ NEVER JSON.parse these files: one dataset of a large report measured 275 MB; parsing it
//      exceeds the sandbox memory cap and kills the build. Here we scan as a STREAM in
//      1 MB chunks; memory use does not depend on file size.
//
//   2. scanHtml(text)       ← MANUALLY UPLOADED report, we know only AS FAR AS THE SCAN REACHES.
//      Someone else's HTML file has no contract: we can only find data blocks written
//      literally in the code (`const D = {...}`, `<script type="application/json">`).
//      Compressed/base64 data, data fetched from an API on page open, data computed in code are
//      NOT seen — so the result always carries `gioiHan` and the UI must print it.
//      And no line of the file's code is run: text reading only, no eval, no iframe.
//
// The scanner does NOT know what a column means (is `gv` cost or cost of goods sold?). It only
// reports variable names, row counts, types. It does infer relations, but always tags them `suyRa: true`.

import type { Dict } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import { StringDecoder } from 'node:string_decoder';

const CHUNK = 1 << 20;          // 1 MB per read chunk
const HEAD_SAMPLE = 8192;          // keep at most 8 KB of the FIRST element to get column names
const META_MAX = 64 * 1024; // declaration blocks larger than this only yield key names
const HTML_PARSE_MAX = 8 * 1024 * 1024;
const MAX_COLUMNS = 60;         // more columns are cut, with `cotConLai`
const MAX_SETS = 200;         // a file with more than this is cut (the ledger must stay small)

// ── 1. Streaming JSON scanner ────────────────────────────────────────────────
// Split into a «machine» that is fed text chunks (`feed`) then finalized (`finish`) for two reasons: the file
// is read in 1 MB chunks so state must survive across chunks, and it can be tested with strings without
// a real file (this machine has no node to run tests — tested in the browser).
function createScanner() {
  let q = false, esc = false;          // inside a string? char after an escape?
  let depth = 0;
  let str: string | null = null;                    // content of the string being read (collected only when needed)
  let lastString: any = null;                // string just finished at depth 1
  let key: any = null;                     // key at depth 1 waiting for its value
  let rootType: any = null;                      // '{' or '[' — type of the file root

  let vKind: string | null = null;                    // 'mang' | 'obj' | 'so' | 'chu'
  let vDepth = 0;                      // depth of the opening bracket itself
  let vCount = 0;                        // number of commas at EXACTLY the element depth
  let vHasItem = false;
  let itemText: any = null;                     // text of the first element (cut at HEAD_SAMPLE)
  let itemDone = false;
  let vObj: any = null;                     // text of a small object block (to parse as a declaration)
  let objTooBig = false;
  let vSo = '';                        // number / true / false / null value
  let vStart = 0;

  let pos = 0;
  const sets: any = [];
  const declarations: Dict = {};                  // every object block at depth 1 that parses

  function closeSet(endPos: number) {
    if (!key) { vKind = null; return; }
    const size = Math.max(0, endPos - vStart + 1);
    if (vKind === 'mang') {
      const cols = itemText ? colNamesFrom(itemText) : [];
      if (sets.length < MAX_SETS) sets.push({
        ten: key,
        kieu: cols.length ? 'table' : 'value array',
        dong: vHasItem ? vCount + 1 : 0,
        cot: cols.slice(0, MAX_COLUMNS),
        cotConLai: Math.max(0, cols.length - MAX_COLUMNS),
        co: size,
      });
    } else if (vKind === 'obj') {
      let o = null;
      if (!objTooBig && vObj) { try { o = JSON.parse(vObj); } catch { o = null; } }
      if (o) declarations[key] = o;
      if (sets.length < MAX_SETS) sets.push({
        ten: key, kieu: 'declaration block', dong: null,
        cot: (o ? Object.keys(o) : colNamesFrom(vObj || '')).slice(0, MAX_COLUMNS),
        cotConLai: 0, co: size,
      });
    } else if (vKind === 'so' || vKind === 'chu') {
      if (sets.length < MAX_SETS) sets.push({
        ten: key, kieu: 'single value', dong: null, cot: [] as any[], cotConLai: 0,
        co: String(vSo).length,
        giaTri: String(vKind === 'chu' ? lastString : vSo).trim().replace(/[,}\]]+$/, '').slice(0, 80),
      });
    }
    key = null; vKind = null; itemText = null; itemDone = false; vObj = null;
    objTooBig = false; vCount = 0; vHasItem = false; vSo = '';
  }

  function feed(s: any) {
    for (let i = 0; i < s.length; i++, pos++) {
      const c = s[i];

      // collect the text of the FIRST array element, and of a small object block
      if (vKind === 'mang' && vHasItem && !itemDone && itemText !== null && itemText.length < HEAD_SAMPLE) itemText += c;
      if (vKind === 'obj' && !objTooBig) { if (vObj.length < META_MAX) vObj += c; else objTooBig = true; }
      if (vKind === 'so' && vSo.length < 120) vSo += c;

      if (q) {
        if (esc) { esc = false; if (str !== null) str += c; continue; }
        if (c === '\\') { esc = true; continue; }
        if (c === '"') { q = false; if (str !== null) { lastString = str; str = null; } continue; }
        if (str !== null) str += c;
        continue;
      }

      if (c === '"') {
        q = true;
        // Collect string content when it may be a KEY at depth 1, or the string VALUE of that key.
        if (depth === 1 && !key) { str = ''; }
        else if (depth === 1 && key && !vKind) { str = ''; vKind = 'chu'; vStart = pos; }
        else str = null;
        // An array of STRINGS (`["Hanoi","Ho Chi Minh City"]`) must also count as having elements —
        // the element-detection branch at the end of the loop never sees the quote.
        if (vKind === 'mang' && depth === vDepth && !vHasItem) { vHasItem = true; if (itemText === null) itemText = c; }
        continue;
      }

      if (c === '{' || c === '[') {
        depth++;
        if (!rootType && depth === 1) rootType = c;
        if (key && !vKind) {
          vKind = c === '[' ? 'mang' : 'obj';
          vDepth = depth; vStart = pos;
          if (vKind === 'obj') vObj = '{';
          continue;
        }
        // The FIRST element of the array being read opens here. This branch is required: `{` and `[`
        // hit the `continue` above and never reach the element-detection at the end of the loop —
        // without it an array-of-objects counts 0 rows and no columns (bug of 05.12.2026).
        if (vKind === 'mang' && depth === vDepth + 1 && !vHasItem) {
          vHasItem = true;
          if (itemText === null) itemText = c;
        }
        continue;
      }

      if (c === '}' || c === ']') {
        if (vKind && (vKind === 'mang' || vKind === 'obj') && depth === vDepth) { closeSet(pos); depth--; continue; }
        depth--;
        if (depth === 0) closeSet(pos);
        continue;
      }

      if (c === ':' && depth === 1 && lastString !== null && !key) {
        key = lastString; lastString = null; vKind = null; vSo = '';
        continue;
      }

      if (c === ',') {
        if (vKind === 'mang' && depth === vDepth) { vCount++; itemDone = true; continue; }
        if (depth === 1) { closeSet(pos - 1); lastString = null; }
        continue;
      }

      if (depth === 1 && key && !vKind && !/\s/.test(c)) { vKind = 'so'; vSo = c; vStart = pos; }
      if (vKind === 'mang' && depth === vDepth && !vHasItem && !/\s/.test(c)) {
        vHasItem = true;
        if (itemText === null) itemText = c;
      }
    }
  }

  function finish() { closeSet(pos); return { bo: sets, khaiBao: declarations, goc: rootType, kyTu: pos }; }
  return { feed, finish };
}

/** Scan one JSON file on disk. Memory use does not depend on file size. */
function scanJsonFile(file: any) {
  const st = fs.statSync(file);
  const scanner = createScanner();
  const decoder = new StringDecoder('utf8');   // multi-byte characters split across chunks stay correct
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(CHUNK);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, CHUNK, null)) > 0) scanner.feed(decoder.write(buf.slice(0, n)));
    const tail = decoder.end();
    if (tail) scanner.feed(tail);
  } finally { fs.closeSync(fd); }
  const r = scanner.finish();
  const warnings: any[] = [];
  if (r.goc === '[') warnings.push(`${path.basename(file)}: the root is an array, so datasets have no names`);
  if (r.bo.length >= MAX_SETS) warnings.push(`${path.basename(file)}: more than ${MAX_SETS} datasets, only the first ${MAX_SETS} are shown`);
  return {
    tep: path.basename(file),
    mb: Math.round(st.size / 1048576 * 10) / 10,
    bytes: st.size,
    bo: r.bo.filter((x: Dict) => x.ten !== 'meta' && x.ten !== '_meta'),
    meta: briefMeta(r.khaiBao.meta || r.khaiBao._meta),
    canhBao: warnings,
  };
}

/** For tests and for small JSON strings. */
function scanJsonText(name: any, str: any) {
  const scanner = createScanner();
  scanner.feed(String(str || ''));
  const r = scanner.finish();
  return {
    tep: name, mb: Math.round(String(str || '').length / 1048576 * 10) / 10, bytes: String(str || '').length,
    bo: r.bo.filter((x: Dict) => x.ten !== 'meta' && x.ten !== '_meta'),
    meta: briefMeta(r.khaiBao.meta || r.khaiBao._meta), canhBao: [] as any[],
  };
}

// First element is an object → take its key names. Only reads depth 1 of that element.
function colNamesFrom(text: any) {
  const s = String(text || '');
  if (s[0] !== '{') return [];
  const out: any[] = [];
  let q = false, esc = false, d = 0, lastChar = null, acc = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (esc) { esc = false; if (acc !== null) acc += c; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') { q = false; if (acc !== null) { lastChar = acc; acc = null; } continue; }
      if (acc !== null) acc += c;
      continue;
    }
    if (c === '"') { q = true; acc = d === 1 ? '' : null; continue; }
    if (c === '{' || c === '[') { d++; continue; }
    if (c === '}' || c === ']') { d--; if (d === 0) break; continue; }
    if (c === ':' && d === 1 && lastChar !== null) { out.push(lastChar); lastChar = null; continue; }
    // UNQUOTED keys (`tinh:[...]`) — not allowed in JSON, but report authors' JS code is full
    // of them. A report file of 05.12.2026 is written entirely this way; skipping them loses the whole block.
    if (d === 1 && lastChar === null && /[A-Za-z_$]/.test(c)) {
      let j = i, name = '';
      while (j < s.length && /[\w$]/.test(s[j])) name += s[j++];
      let k = j;
      while (k < s.length && /\s/.test(s[k])) k++;
      if (s[k] === ':' && name) { out.push(name); i = k; }
      else i = j - 1;
    }
  }
  return out;
}

// Try to read a literal block as real data. JSON first; failing that, quote the keys
// and retry — only when the block has no single quotes, backticks or functions, because this quoting
// is a text edit and could touch content inside strings.
function tryParse(text: string) {
  try { return JSON.parse(text); } catch { /* keep trying */ }
  if (text.length > HTML_PARSE_MAX) return null;
  if (/['`]|function|=>/.test(text)) return null;
  try { return JSON.parse(text.replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')); } catch { return null; }
}

// Some packages have a very long `meta` (including tie-outs, store lists). Keep only the
// fields about SOURCE and DATE WINDOW — that is what viewers need, and it keeps the ledger small.
const META_KEYS = ['report_id', 'tab', 'version', 'generated_at', 'schema', 'chain',
  'mtd_start', 'mtd_end', 'mtd_days', 'ytd_start', 'ytd_end', 'week_label',
  'sales_source', 'sales_formula', 'spine_source', 'spine_version'];
function briefMeta(m: Dict) {
  if (!m || typeof m !== 'object') return null;
  const o: Dict = {};
  for (const k of META_KEYS) if (m[k] !== undefined && typeof m[k] !== 'object') o[k] = m[k];
  if (m.rr_nguon && typeof m.rr_nguon === 'object' && m.rr_nguon.nguon) o.runrate_source = String(m.rr_nguon.nguon);
  return Object.keys(o).length ? o : null;
}

/** At build time: scan every .json file in the query output folder. */
function scanJsonDir(dir: any) {
  let names: any[] = [];
  try { names = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.json')); } catch { return null; }
  if (!names.length) return null;
  const files: any[] = [], warnings: any[] = [];
  for (const f of names.sort()) {
    try { files.push(scanJsonFile(path.join(dir, f))); }
    catch (e) { warnings.push(`${f}: could not scan (${e.message})`); }
  }
  return {
    nguon: 'app', luc: Date.now(),
    tep: files, bang: groupTablesByCols(files),
    canhBao: warnings.concat.apply(warnings, files.map((t) => t.canhBao || [])),
    gioiHan: '',
  };
}

// A dataset stored COLUMN-WISE (one equal-length array per column) says nothing per array;
// grouping arrays with the same row count gives "one table of N rows × M columns".
function groupTablesByCols(files: any) {
  const out: any[] = [];
  for (const t of files) {
    const byRow = new Map();
    for (const b of t.bo) {
      if (b.kieu !== 'value array' || !b.dong) continue;
      if (!byRow.has(b.dong)) byRow.set(b.dong, []);
      byRow.get(b.dong).push(b.ten);
    }
    for (const [rowId, cols] of byRow) {
      if (cols.length < 3) continue;                  // 1–2 arrays of equal length are a coincidence
      out.push({ tep: t.tep, dong: rowId, cot: cols, suyRa: true });
    }
  }
  return out;
}

// ── 2. Scan a manually uploaded HTML file ────────────────────────────────────
// No code is run: only bracket matching to extract each literal block, then measure it.
function matchBracket(s: any, i: number) {
  const opener = s[i], close = opener === '[' ? ']' : '}';
  let d = 0, q = null, esc = false;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (q) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if (c === opener) d++;
    else if (c === close) { d--; if (d === 0) return j; }
  }
  return -1;
}

function scanBlock(name: string, text: any) {
  const out: Dict = { ten: name, co: text.length };
  const v = tryParse(text);
  if (Array.isArray(v)) {
    const startsObject = !!(v.length && v[0] && typeof v[0] === 'object' && !Array.isArray(v[0]));
    out.kieu = startsObject ? 'table' : 'value array';
    out.dong = v.length;
    out.cot = startsObject ? Object.keys(v[0]).slice(0, MAX_COLUMNS) : [];
    out.mau = v.slice(0, 3);
    return out;
  }
  if (v && typeof v === 'object') {
    out.kieu = 'table group';
    out.bang = Object.keys(v).map((k) => {
      const x = v[k];
      if (Array.isArray(x)) {
        const startsObject = !!(x.length && x[0] && typeof x[0] === 'object' && !Array.isArray(x[0]));
        return { ten: k, kieu: startsObject ? 'table' : 'value array', dong: x.length,
          cot: startsObject ? Object.keys(x[0]).slice(0, MAX_COLUMNS) : [], mau: x.slice(0, 3) };
      }
      if (x && typeof x === 'object') return { ten: k, kieu: 'declaration block', cot: Object.keys(x).slice(0, MAX_COLUMNS) };
      return { ten: k, kieu: 'single value', giaTri: String(x).slice(0, 80) };
    });
    out.quanHe = inferRelations(v);
    return out;
  }
  // Could not parse (unquoted keys, functions, too large) → measure by structure.
  out.kieu = text[0] === '[' ? 'array (values unreadable)' : 'block (values unreadable)';
  out.cot = colNamesFrom(text).slice(0, MAX_COLUMNS);
  out.khongParse = true;
  return out;
}

// Index column → lookup table: an integer column whose values all lie in [0, lookup length).
// Only a HYPOTHESIS (tagged `suyRa`), since two tables of the same size can be a coincidence.
function inferRelations(o: Dict) {
  const arrays = Object.keys(o).filter((k) => Array.isArray(o[k]));
  const dm = arrays.filter((k) => o[k].length && o[k].every((x: any) => typeof x === 'string'));
  const out: any[] = [];
  for (const c of arrays) {
    const v = o[c];
    if (!v.length || !v.every((x: any) => Number.isInteger(x))) continue;
    const sampleText = v.slice(0, 5000);
    const max = Math.max.apply(null, sampleText), min = Math.min.apply(null, sampleText);
    if (min < 0) continue;
    for (const d of dm) {
      if (d === c || o[d].length !== max + 1) continue;
      out.push({ cot: c, troSang: d, soMuc: o[d].length, suyRa: true });
    }
  }
  return out;
}

/** Manually uploaded report: `html` is the file content as a string. */
function scanHtml(html: string) {
  const t = String(html || '');
  const blocks: any[] = [], warnings: any[] = [];
  const pat = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([[{])/g;
  let m;
  while ((m = pat.exec(t))) {
    const i = m.index + m[0].length - 1;
    const j = matchBracket(t, i);
    if (j < 0) { warnings.push(`block \`${m[1]}\`: unclosed bracket, skipped`); continue; }
    if (j - i >= 60) {
      const k = scanBlock(m[1], t.slice(i, j + 1));
      // A block whose values cannot be read AND has no column names is almost certainly code
      // (color tables, config, functions) — putting it in the data model table only adds noise.
      // A block whose values cannot be read is kept only when it is LARGE ENOUGH to plausibly be data;
      // a small unparsable block is almost always code (color tables, config, functions).
      if (!k.khongParse || (k.co >= 200 && k.cot && k.cot.length)) blocks.push(k);
    }
    pat.lastIndex = j;
  }
  const sc = /<script[^>]+type\s*=\s*["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi;
  while ((m = sc.exec(t))) {
    const name = (/id\s*=\s*["']([^"']+)["']/i.exec(m[0]) || [null, 'script json'])[1];
    blocks.push(scanBlock(name, m[1].trim()));
  }
  blocks.sort((a, b) => b.co - a.co);
  if (/DecompressionStream|__INLINE_GZ__|ingestInlineGz|atob\s*\(/.test(t)) {
    warnings.push('The file has compressed or base64 data that is not scanned. The actual data may be larger.');
  }
  if (/fetch\s*\(|XMLHttpRequest/.test(t)) {
    warnings.push('The file loads data over the network when opened. That data is not included.');
  }
  return {
    nguon: 'tai-tay', luc: Date.now(),
    tep: [{ tep: '(uploaded file)', bytes: t.length, mb: Math.round(t.length / 1048576 * 10) / 10, bo: [] as any[], meta: null }],
    khoi: blocks.slice(0, 40), canhBao: warnings,
    gioiHan: 'Shows only data written directly in the file. Compressed data, data loaded from an API and data '
      + 'computed in code are not included. Column names are the report author\'s variable names.',
  };
}

export {
  scanJsonDir, scanHtml, scanJsonFile, scanJsonText,
  createScanner as _createScanner, colNamesFrom as _colNamesFrom, inferRelations as _inferRelations, matchBracket as _matchBracket,
};
