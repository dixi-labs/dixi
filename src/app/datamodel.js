'use strict';
// datamodel.js — answers "what data is in this report".
//
// Two entry points, two DIFFERENT levels of certainty — the UI must say which one:
//
//   1. quetThuMucJson(dir)  ← at BUILD time, CERTAIN.
//      The JSON files produced by the queries are still on disk, so we can read the exact dataset
//      names, exact row counts, exact column lists, and the `meta` block (Databricks source,
//      formulas, date window) that the query itself declared.
//      ⚠ NEVER JSON.parse these files: one dataset of a large report measured 275 MB; parsing it
//      exceeds the sandbox memory cap and kills the build. Here we scan as a STREAM in
//      1 MB chunks; memory use does not depend on file size.
//
//   2. quetHtml(text)       ← MANUALLY UPLOADED report, we know only AS FAR AS THE SCAN REACHES.
//      Someone else's HTML file has no contract: we can only find data blocks written
//      literally in the code (`const D = {...}`, `<script type="application/json">`).
//      Compressed/base64 data, data fetched from an API on page open, data computed in code are
//      NOT seen — so the result always carries `gioiHan` and the UI must print it.
//      And no line of the file's code is run: text reading only, no eval, no iframe.
//
// The scanner does NOT know what a column means (is `gv` cost or cost of goods sold?). It only
// reports variable names, row counts, types. It does infer relations, but always tags them `suyRa: true`.

const fs = require('fs');
const path = require('path');
const { StringDecoder } = require('string_decoder');

const KHUC = 1 << 20;          // 1 MB per read chunk
const MAU_DAU = 8192;          // keep at most 8 KB of the FIRST element to get column names
const META_TOI_DA = 64 * 1024; // declaration blocks larger than this only yield key names
const HTML_PARSE_TOI_DA = 8 * 1024 * 1024;
const COT_TOI_DA = 60;         // more columns are cut, with `cotConLai`
const BO_TOI_DA = 200;         // a file with more than this is cut (the ledger must stay small)

// ── 1. Streaming JSON scanner ────────────────────────────────────────────────
// Split into a «machine» that is fed text chunks (`nap`) then finalized (`ket`) for two reasons: the file
// is read in 1 MB chunks so state must survive across chunks, and it can be tested with strings without
// a real file (this machine has no node to run tests — tested in the browser).
function taoMay() {
  let q = false, esc = false;          // inside a string? char after an escape?
  let depth = 0;
  let chuoi = null;                    // content of the string being read (collected only when needed)
  let chuoiCuoi = null;                // string just finished at depth 1
  let khoa = null;                     // key at depth 1 waiting for its value
  let goc = null;                      // '{' or '[' — type of the file root

  let vKieu = null;                    // 'mang' | 'obj' | 'so' | 'chu'
  let vDepth = 0;                      // depth of the opening bracket itself
  let vDem = 0;                        // number of commas at EXACTLY the element depth
  let vCoPhanTu = false;
  let vMau = null;                     // text of the first element (cut at MAU_DAU)
  let vMauXong = false;
  let vObj = null;                     // text of a small object block (to parse as a declaration)
  let vObjQuaLon = false;
  let vSo = '';                        // number / true / false / null value
  let vBatDau = 0;

  let pos = 0;
  const bo = [];
  const khaiBao = {};                  // every object block at depth 1 that parses

  function chot(ketThuc) {
    if (!khoa) { vKieu = null; return; }
    const co = Math.max(0, ketThuc - vBatDau + 1);
    if (vKieu === 'mang') {
      const cot = vMau ? tenCotTuChu(vMau) : [];
      if (bo.length < BO_TOI_DA) bo.push({
        ten: khoa,
        kieu: cot.length ? 'table' : 'value array',
        dong: vCoPhanTu ? vDem + 1 : 0,
        cot: cot.slice(0, COT_TOI_DA),
        cotConLai: Math.max(0, cot.length - COT_TOI_DA),
        co,
      });
    } else if (vKieu === 'obj') {
      let o = null;
      if (!vObjQuaLon && vObj) { try { o = JSON.parse(vObj); } catch { o = null; } }
      if (o) khaiBao[khoa] = o;
      if (bo.length < BO_TOI_DA) bo.push({
        ten: khoa, kieu: 'declaration block', dong: null,
        cot: (o ? Object.keys(o) : tenCotTuChu(vObj || '')).slice(0, COT_TOI_DA),
        cotConLai: 0, co,
      });
    } else if (vKieu === 'so' || vKieu === 'chu') {
      if (bo.length < BO_TOI_DA) bo.push({
        ten: khoa, kieu: 'single value', dong: null, cot: [], cotConLai: 0,
        co: String(vSo).length,
        giaTri: String(vKieu === 'chu' ? chuoiCuoi : vSo).trim().replace(/[,}\]]+$/, '').slice(0, 80),
      });
    }
    khoa = null; vKieu = null; vMau = null; vMauXong = false; vObj = null;
    vObjQuaLon = false; vDem = 0; vCoPhanTu = false; vSo = '';
  }

  function nap(s) {
    for (let i = 0; i < s.length; i++, pos++) {
      const c = s[i];

      // collect the text of the FIRST array element, and of a small object block
      if (vKieu === 'mang' && vCoPhanTu && !vMauXong && vMau !== null && vMau.length < MAU_DAU) vMau += c;
      if (vKieu === 'obj' && !vObjQuaLon) { if (vObj.length < META_TOI_DA) vObj += c; else vObjQuaLon = true; }
      if (vKieu === 'so' && vSo.length < 120) vSo += c;

      if (q) {
        if (esc) { esc = false; if (chuoi !== null) chuoi += c; continue; }
        if (c === '\\') { esc = true; continue; }
        if (c === '"') { q = false; if (chuoi !== null) { chuoiCuoi = chuoi; chuoi = null; } continue; }
        if (chuoi !== null) chuoi += c;
        continue;
      }

      if (c === '"') {
        q = true;
        // Collect string content when it may be a KEY at depth 1, or the string VALUE of that key.
        if (depth === 1 && !khoa) { chuoi = ''; }
        else if (depth === 1 && khoa && !vKieu) { chuoi = ''; vKieu = 'chu'; vBatDau = pos; }
        else chuoi = null;
        // An array of STRINGS (`["Hanoi","Ho Chi Minh City"]`) must also count as having elements —
        // the element-detection branch at the end of the loop never sees the quote.
        if (vKieu === 'mang' && depth === vDepth && !vCoPhanTu) { vCoPhanTu = true; if (vMau === null) vMau = c; }
        continue;
      }

      if (c === '{' || c === '[') {
        depth++;
        if (!goc && depth === 1) goc = c;
        if (khoa && !vKieu) {
          vKieu = c === '[' ? 'mang' : 'obj';
          vDepth = depth; vBatDau = pos;
          if (vKieu === 'obj') vObj = '{';
          continue;
        }
        // The FIRST element of the array being read opens here. This branch is required: `{` and `[`
        // hit the `continue` above and never reach the element-detection at the end of the loop —
        // without it an array-of-objects counts 0 rows and no columns (bug of 05.12.2026).
        if (vKieu === 'mang' && depth === vDepth + 1 && !vCoPhanTu) {
          vCoPhanTu = true;
          if (vMau === null) vMau = c;
        }
        continue;
      }

      if (c === '}' || c === ']') {
        if (vKieu && (vKieu === 'mang' || vKieu === 'obj') && depth === vDepth) { chot(pos); depth--; continue; }
        depth--;
        if (depth === 0) chot(pos);
        continue;
      }

      if (c === ':' && depth === 1 && chuoiCuoi !== null && !khoa) {
        khoa = chuoiCuoi; chuoiCuoi = null; vKieu = null; vSo = '';
        continue;
      }

      if (c === ',') {
        if (vKieu === 'mang' && depth === vDepth) { vDem++; vMauXong = true; continue; }
        if (depth === 1) { chot(pos - 1); chuoiCuoi = null; }
        continue;
      }

      if (depth === 1 && khoa && !vKieu && !/\s/.test(c)) { vKieu = 'so'; vSo = c; vBatDau = pos; }
      if (vKieu === 'mang' && depth === vDepth && !vCoPhanTu && !/\s/.test(c)) {
        vCoPhanTu = true;
        if (vMau === null) vMau = c;
      }
    }
  }

  function ket() { chot(pos); return { bo, khaiBao, goc, kyTu: pos }; }
  return { nap, ket };
}

/** Scan one JSON file on disk. Memory use does not depend on file size. */
function quetMotTepJson(file) {
  const st = fs.statSync(file);
  const may = taoMay();
  const dec = new StringDecoder('utf8');   // multi-byte characters split across chunks stay correct
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(KHUC);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, KHUC, null)) > 0) may.nap(dec.write(buf.slice(0, n)));
    const con = dec.end();
    if (con) may.nap(con);
  } finally { fs.closeSync(fd); }
  const r = may.ket();
  const canhBao = [];
  if (r.goc === '[') canhBao.push(`${path.basename(file)}: the root is an array, so datasets have no names`);
  if (r.bo.length >= BO_TOI_DA) canhBao.push(`${path.basename(file)}: more than ${BO_TOI_DA} datasets, only the first ${BO_TOI_DA} are shown`);
  return {
    tep: path.basename(file),
    mb: Math.round(st.size / 1048576 * 10) / 10,
    bytes: st.size,
    bo: r.bo.filter((x) => x.ten !== 'meta' && x.ten !== '_meta'),
    meta: metaGon(r.khaiBao.meta || r.khaiBao._meta),
    canhBao,
  };
}

/** For tests and for small JSON strings. */
function quetChuoiJson(ten, chuoi) {
  const may = taoMay();
  may.nap(String(chuoi || ''));
  const r = may.ket();
  return {
    tep: ten, mb: Math.round(String(chuoi || '').length / 1048576 * 10) / 10, bytes: String(chuoi || '').length,
    bo: r.bo.filter((x) => x.ten !== 'meta' && x.ten !== '_meta'),
    meta: metaGon(r.khaiBao.meta || r.khaiBao._meta), canhBao: [],
  };
}

// First element is an object → take its key names. Only reads depth 1 of that element.
function tenCotTuChu(chu) {
  const s = String(chu || '');
  if (s[0] !== '{') return [];
  const ra = [];
  let q = false, esc = false, d = 0, cuoi = null, gom = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (esc) { esc = false; if (gom !== null) gom += c; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') { q = false; if (gom !== null) { cuoi = gom; gom = null; } continue; }
      if (gom !== null) gom += c;
      continue;
    }
    if (c === '"') { q = true; gom = d === 1 ? '' : null; continue; }
    if (c === '{' || c === '[') { d++; continue; }
    if (c === '}' || c === ']') { d--; if (d === 0) break; continue; }
    if (c === ':' && d === 1 && cuoi !== null) { ra.push(cuoi); cuoi = null; continue; }
    // UNQUOTED keys (`tinh:[...]`) — not allowed in JSON, but report authors' JS code is full
    // of them. A report file of 05.12.2026 is written entirely this way; skipping them loses the whole block.
    if (d === 1 && cuoi === null && /[A-Za-z_$]/.test(c)) {
      let j = i, ten = '';
      while (j < s.length && /[\w$]/.test(s[j])) ten += s[j++];
      let k = j;
      while (k < s.length && /\s/.test(s[k])) k++;
      if (s[k] === ':' && ten) { ra.push(ten); i = k; }
      else i = j - 1;
    }
  }
  return ra;
}

// Try to read a literal block as real data. JSON first; failing that, quote the keys
// and retry — only when the block has no single quotes, backticks or functions, because this quoting
// is a text edit and could touch content inside strings.
function thuParse(chu) {
  try { return JSON.parse(chu); } catch { /* keep trying */ }
  if (chu.length > HTML_PARSE_TOI_DA) return null;
  if (/['`]|function|=>/.test(chu)) return null;
  try { return JSON.parse(chu.replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')); } catch { return null; }
}

// Some packages have a very long `meta` (including tie-outs, store lists). Keep only the
// fields about SOURCE and DATE WINDOW — that is what viewers need, and it keeps the ledger small.
const META_GIU = ['report_id', 'tab', 'version', 'generated_at', 'schema', 'chain',
  'mtd_start', 'mtd_end', 'mtd_days', 'ytd_start', 'ytd_end', 'week_label',
  'sales_source', 'sales_formula', 'spine_source', 'spine_version'];
function metaGon(m) {
  if (!m || typeof m !== 'object') return null;
  const o = {};
  for (const k of META_GIU) if (m[k] !== undefined && typeof m[k] !== 'object') o[k] = m[k];
  if (m.rr_nguon && typeof m.rr_nguon === 'object' && m.rr_nguon.nguon) o.runrate_source = String(m.rr_nguon.nguon);
  return Object.keys(o).length ? o : null;
}

/** At build time: scan every .json file in the query output folder. */
function quetThuMucJson(dir) {
  let names = [];
  try { names = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.json')); } catch { return null; }
  if (!names.length) return null;
  const tep = [], canhBao = [];
  for (const f of names.sort()) {
    try { tep.push(quetMotTepJson(path.join(dir, f))); }
    catch (e) { canhBao.push(`${f}: could not scan (${e.message})`); }
  }
  return {
    nguon: 'app', luc: Date.now(),
    tep, bang: gomBangTheoCot(tep),
    canhBao: canhBao.concat.apply(canhBao, tep.map((t) => t.canhBao || [])),
    gioiHan: '',
  };
}

// A dataset stored COLUMN-WISE (one equal-length array per column) says nothing per array;
// grouping arrays with the same row count gives "one table of N rows × M columns".
function gomBangTheoCot(tep) {
  const ra = [];
  for (const t of tep) {
    const theoDong = new Map();
    for (const b of t.bo) {
      if (b.kieu !== 'value array' || !b.dong) continue;
      if (!theoDong.has(b.dong)) theoDong.set(b.dong, []);
      theoDong.get(b.dong).push(b.ten);
    }
    for (const [dong, cot] of theoDong) {
      if (cot.length < 3) continue;                  // 1–2 arrays of equal length are a coincidence
      ra.push({ tep: t.tep, dong, cot, suyRa: true });
    }
  }
  return ra;
}

// ── 2. Scan a manually uploaded HTML file ────────────────────────────────────
// No code is run: only bracket matching to extract each literal block, then measure it.
function canNgoac(s, i) {
  const mo = s[i], dong = mo === '[' ? ']' : '}';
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
    if (c === mo) d++;
    else if (c === dong) { d--; if (d === 0) return j; }
  }
  return -1;
}

function doMotKhoi(ten, chu) {
  const out = { ten, co: chu.length };
  const v = thuParse(chu);
  if (Array.isArray(v)) {
    const dauObj = !!(v.length && v[0] && typeof v[0] === 'object' && !Array.isArray(v[0]));
    out.kieu = dauObj ? 'table' : 'value array';
    out.dong = v.length;
    out.cot = dauObj ? Object.keys(v[0]).slice(0, COT_TOI_DA) : [];
    out.mau = v.slice(0, 3);
    return out;
  }
  if (v && typeof v === 'object') {
    out.kieu = 'table group';
    out.bang = Object.keys(v).map((k) => {
      const x = v[k];
      if (Array.isArray(x)) {
        const dauObj = !!(x.length && x[0] && typeof x[0] === 'object' && !Array.isArray(x[0]));
        return { ten: k, kieu: dauObj ? 'table' : 'value array', dong: x.length,
          cot: dauObj ? Object.keys(x[0]).slice(0, COT_TOI_DA) : [], mau: x.slice(0, 3) };
      }
      if (x && typeof x === 'object') return { ten: k, kieu: 'declaration block', cot: Object.keys(x).slice(0, COT_TOI_DA) };
      return { ten: k, kieu: 'single value', giaTri: String(x).slice(0, 80) };
    });
    out.quanHe = suyRaQuanHe(v);
    return out;
  }
  // Could not parse (unquoted keys, functions, too large) → measure by structure.
  out.kieu = chu[0] === '[' ? 'array (values unreadable)' : 'block (values unreadable)';
  out.cot = tenCotTuChu(chu).slice(0, COT_TOI_DA);
  out.khongParse = true;
  return out;
}

// Index column → lookup table: an integer column whose values all lie in [0, lookup length).
// Only a HYPOTHESIS (tagged `suyRa`), since two tables of the same size can be a coincidence.
function suyRaQuanHe(o) {
  const mang = Object.keys(o).filter((k) => Array.isArray(o[k]));
  const dm = mang.filter((k) => o[k].length && o[k].every((x) => typeof x === 'string'));
  const ra = [];
  for (const c of mang) {
    const v = o[c];
    if (!v.length || !v.every((x) => Number.isInteger(x))) continue;
    const mau = v.slice(0, 5000);
    const max = Math.max.apply(null, mau), min = Math.min.apply(null, mau);
    if (min < 0) continue;
    for (const d of dm) {
      if (d === c || o[d].length !== max + 1) continue;
      ra.push({ cot: c, troSang: d, soMuc: o[d].length, suyRa: true });
    }
  }
  return ra;
}

/** Manually uploaded report: `html` is the file content as a string. */
function quetHtml(html) {
  const t = String(html || '');
  const khoi = [], canhBao = [];
  const pat = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([[{])/g;
  let m;
  while ((m = pat.exec(t))) {
    const i = m.index + m[0].length - 1;
    const j = canNgoac(t, i);
    if (j < 0) { canhBao.push(`block \`${m[1]}\`: unclosed bracket, skipped`); continue; }
    if (j - i >= 60) {
      const k = doMotKhoi(m[1], t.slice(i, j + 1));
      // A block whose values cannot be read AND has no column names is almost certainly code
      // (color tables, config, functions) — putting it in the data model table only adds noise.
      // A block whose values cannot be read is kept only when it is LARGE ENOUGH to plausibly be data;
      // a small unparsable block is almost always code (color tables, config, functions).
      if (!k.khongParse || (k.co >= 200 && k.cot && k.cot.length)) khoi.push(k);
    }
    pat.lastIndex = j;
  }
  const sc = /<script[^>]+type\s*=\s*["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi;
  while ((m = sc.exec(t))) {
    const ten = (/id\s*=\s*["']([^"']+)["']/i.exec(m[0]) || [null, 'script json'])[1];
    khoi.push(doMotKhoi(ten, m[1].trim()));
  }
  khoi.sort((a, b) => b.co - a.co);
  if (/DecompressionStream|__INLINE_GZ__|ingestInlineGz|atob\s*\(/.test(t)) {
    canhBao.push('The file has compressed or base64 data that is not scanned. The actual data may be larger.');
  }
  if (/fetch\s*\(|XMLHttpRequest/.test(t)) {
    canhBao.push('The file loads data over the network when opened. That data is not included.');
  }
  return {
    nguon: 'tai-tay', luc: Date.now(),
    tep: [{ tep: '(uploaded file)', bytes: t.length, mb: Math.round(t.length / 1048576 * 10) / 10, bo: [], meta: null }],
    khoi: khoi.slice(0, 40), canhBao,
    gioiHan: 'Shows only data written directly in the file. Compressed data, data loaded from an API and data '
      + 'computed in code are not included. Column names are the report author\'s variable names.',
  };
}

module.exports = {
  quetThuMucJson, quetHtml, quetMotTepJson, quetChuoiJson,
  _taoMay: taoMay, _tenCotTuChu: tenCotTuChu, _suyRaQuanHe: suyRaQuanHe, _canNgoac: canNgoac,
};
