// exportx.ts — «Download data (Excel)» for a report, and the data behind e-mailed reports (email.js).
//
// The data comes from the SAME file the person would open: the built report embeds its datasets (gzip + base64,
// inject-lean.mjs), so an Excel export always matches what is on screen — and row-level security holds by itself,
// because a scoped viewer's file only contains their rows (rls.view). Reports uploaded as finished HTML have no
// embedded datasets: Excel is then not offered.
//
// The .xlsx is written here (zip + SpreadsheetML, inline strings): no npm package. One sheet per dataset, at most
// MAX_ROWS rows each; larger datasets are cut and the sheet says so in its last row.

import type { Dict } from '../types/core.js';
import fs = require('node:fs');
import zlib = require('node:zlib');

const MAX_FILE = 80 * 1048576;     // larger report files are not unpacked in the app process (memory)
const MAX_ROWS = 200000;           // rows per sheet
const MAX_CELLS = 4000000;         // whole workbook

/** Datasets embedded in a built report file: [{ name, columns:[names], rows:[[values]] }]. [] when there are none. */
const MAX_DATA = 150 * 1048576;
function datasets(file: any) {
  const st = fs.statSync(file);
  if (st.size > MAX_FILE) throw new Error(`The report file (${Math.round(st.size / 1048576)} MB) is too large to export. Use Explore to filter the data.`);
  const html = fs.readFileSync(file, 'latin1');            // base64 + ASCII markers: latin1 keeps offsets 1:1 and is cheap
  const i = html.indexOf('var __INLINE_FILES_GZ__ = [');
  if (i < 0) return [];
  const out: any[] = [];
  let left = MAX_DATA;                                     // a few hundred KB can unpack to a gigabyte
  let p = html.indexOf('[', i) + 1;
  for (;;) {
    const a = html.indexOf('"', p);
    if (a < 0) break;
    const beforeTable = html.slice(p, a).trim();
    if (beforeTable && beforeTable !== ',') break;                      // end of the array
    const b = html.indexOf('"', a + 1);
    if (b < 0) break;
    let doc;
    try { const raw = zlib.gunzipSync(Buffer.from(html.slice(a + 1, b), 'base64'), { maxOutputLength: Math.max(1, left) }); left -= raw.length; doc = JSON.parse(raw.toString('utf8')); }
    catch (e) { if ((e as Dict).code === 'ERR_BUFFER_TOO_LARGE') throw new Error('The data of this report is too large to export. Use Explore to filter the data.'); p = b + 1; continue; }
    p = b + 1;
    const d = doc && doc.data;
    const rows = Array.isArray(d) ? d : d && Array.isArray(d.rows) ? d.rows : null;
    if (!rows) continue;
    let cols = d && Array.isArray(d.columns) ? d.columns.map((c: Dict) => (c && typeof c === 'object' ? c.name : String(c))) : [];
    if (!cols.length) { const s = new Set<any>(); rows.slice(0, 200).forEach((r: Dict) => r && typeof r === 'object' && !Array.isArray(r) && Object.keys(r).forEach((k) => s.add(k))); cols = [...s]; }
    out.push({ name: String(doc.name || 'data').replace(/\.json$/i, ''), columns: cols,
      rows: rows.map((r: any) => (Array.isArray(r) ? r : cols.map((c: string | number) => (r == null ? null : r[c])))) });
  }
  return out;
}

// ── minimal .xlsx writer ─────────────────────────────────────────────────────────────────────────
const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(buf: any) { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function zip(files: any) {
  const parts: any[] = [], dir: any[] = [];
  let off = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8');
    const comp = zlib.deflateRawSync(data, { level: 6 });
    const crc = crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt32LE(0, 10); h.writeUInt32LE(crc, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
    parts.push(h, name, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(0, 12); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42);
    dir.push(c, name);
    off += h.length + name.length + comp.length;
  }
  const cd = Buffer.concat(dir);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10);
  e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat(parts.concat([cd, e]));
}
const xml = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as Dict<string>)[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
function colLetters(i: number) { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
function cellXml(v: any, ref: string) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
  if (typeof v === 'boolean') return `<c r="${ref}" t="b"><v>${v ? 1 : 0}</v></c>`;
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(s.slice(0, 32767))}</t></is></c>`;
}
function sheetXml(ds: Dict) {
  const out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>'];
  const rowXml = (r: string | number, vals: any[]) => `<row r="${r}">${vals.map((v: any, j: any) => cellXml(v, colLetters(j) + r)).join('')}</row>`;
  out.push(rowXml(1, ds.columns));
  ds.rows.forEach((row: any, i: number) => out.push(rowXml(i + 2, row)));
  if (ds.cut) out.push(rowXml(ds.rows.length + 2, [`Truncated: ${ds.rows.length} of ${ds.cut} rows exported. Use Explore to filter the data.`]));
  out.push('</sheetData></worksheet>');
  return out.join('');
}
/** sheets: [{ name, columns, rows }] → .xlsx Buffer. */
function xlsx(sheets: any[]) {
  let o = 0;
  const sheetNames = new Set<any>();
  const ds = sheets.map((s: Dict) => {
    let n = String(s.name || 'data').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || 'data';
    let k = 2; while (sheetNames.has(n.toLowerCase())) n = n.slice(0, 28) + ' ' + k++;
    sheetNames.add(n.toLowerCase());
    const remaining = Math.max(0, Math.floor((MAX_CELLS - o) / Math.max(1, s.columns.length)));
    const maxRows = Math.min(MAX_ROWS, remaining);
    const rows = s.rows.length > maxRows ? s.rows.slice(0, maxRows) : s.rows;
    o += rows.length * s.columns.length;
    return { name: n, columns: s.columns, rows, cut: s.rows.length > rows.length ? s.rows.length : 0 };
  });
  if (!ds.length) ds.push({ name: 'data', columns: ['No data'], rows: [] as any[], cut: 0 });
  const files = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + ds.map((d: any, i: number) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
      + ds.map((d: Dict, i: number) => `<sheet name="${xml(d.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + ds.map((d: any, i: number) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') + '</Relationships>' },
  ].concat(ds.map((d: any, i: number) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(d) })));
  return zip(files);
}

/** The report file as a workbook: { buf, sheets } or null when the file has no embedded data. */
function workbookFor(file: any) {
  const ds = datasets(file);
  return ds.length ? { buf: xlsx(ds), sheets: ds.length } : null;
}

export { datasets, xlsx, workbookFor, crc32 };
