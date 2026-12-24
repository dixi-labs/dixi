// tablefile.ts: the rows of an .xlsx or .csv file, read here without an npm package.
//
//   parseFile(buf, name) → [{ n: row number in the file, v: [cells] }] of the first sheet: what uploads, data scopes and Compare read
//   openFile(buf, name)  → { kind, sheets: [{ name, hidden }], read(i) → { rows, merges } }: any sheet, for the cleaning steps
//                          (prep.js). Dates come as «yyyy-mm-dd» text instead of Excel's serial number, and merged cells are listed.

import type { Dict, Fn } from '../types/core.js';
import { readCsv } from '../lib/csv.js';
import zlib = require('node:zlib');

// A small zip can unpack to gigabytes, and one far cell address can ask for a row of millions of cells: everything is counted while it is read.
const LIMITS = { part: 160 * 1048576, small: 8 * 1048576, rows: 1048576, cols: 16384, cells: 10000000, merges: 100000, ms: 10000 };      // rows and columns: what Excel itself allows
const many = (n: number) => n.toLocaleString('en-US');
const tooMany = (what: string) => new Error(`The file has more than ${what}. Upload a smaller file.`);

function parseCsv(text: string, given?: string | undefined) {
  text = text.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const count = (ch: string) => { let n = 0, q = false; for (const x of firstLine) { if (x === '"') q = !q; else if (!q && x === ch) n++; } return n; };
  const sep = given || [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
  return readCsv(text, sep, (n: number) => { if (n > LIMITS.rows) throw tooMany(`${many(LIMITS.rows)} rows`); }).map((v: any, i: number) => ({ n: i + 1, v }));
}
/** The separator of a file that may start with title lines: the one that cuts most of the first lines into the same number of cells. */
function separatorOf(text: string) {
  const lines = text.replace(/^\uFEFF/, '').slice(0, 200000).split(/\r?\n/).filter((x: string) => x.trim()).slice(0, 60);
  const score = (ch: string) => {
    const seen = new Map();
    for (const line of lines) { let n = 0, q = false; for (const x of line) { if (x === '"') q = !q; else if (!q && x === ch) n++; } if (n) seen.set(n, (seen.get(n) || 0) + 1); }
    return Math.max(0, ...seen.values());
  };
  return ['\t', ';', ','].map((ch) => ({ ch, n: score(ch) })).sort((a, b) => b.n - a.n)[0].ch;      // equal: a comma may be the decimal sign
}
function readZip(buf: Buffer) {
  let i = buf.length - 22;
  while (i >= 0 && buf.readUInt32LE(i) !== 0x06054b50) i--;
  if (i < 0) throw new Error('The file is not a valid .xlsx (zip) file.');
  const n = buf.readUInt16LE(i + 10);
  let p = buf.readUInt32LE(i + 16);
  const files: Dict = {};
  for (let k = 0; k < n; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    files[buf.toString('utf8', p + 46, p + 46 + nl)] = { method, csize, lho };
    p += 46 + nl + xl + cl;
  }
  return (name: string | number, max = LIMITS.part) => {
    const f = files[name];
    if (!f) return null;
    const start = f.lho + 30 + buf.readUInt16LE(f.lho + 26) + buf.readUInt16LE(f.lho + 28);
    const raw = buf.subarray(start, start + f.csize);
    const big = () => new Error(`A part of this .xlsx file is larger than ${max / 1048576} MB when unpacked. Upload a smaller file.`);
    if (f.method !== 8) { if (raw.length > max) throw big(); return raw.toString('utf8'); }
    try { return zlib.inflateRawSync(raw, { maxOutputLength: max }).toString('utf8'); } catch (e) { throw e.code === 'ERR_BUFFER_TOO_LARGE' ? big() : new Error('The file is not a valid .xlsx file.'); }
  };
}
const xmlText = (s: string) => String(s).replace(/<[^<>]+>/g, '').replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
  const map: Dict = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
  if (map[e.toLowerCase()]) return map[e.toLowerCase()];
  return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
});
const damaged = () => new Error('This .xlsx file is damaged. Open it in Excel, save it again and upload it.');
/** Every <tag …>body</tag> of a text, in order: fn(attributes, body). Searched from place to place, so that a broken file cannot take long. */
function each(xml: any, tag: string, fn: Fn) {
  const open = '<' + tag, close = `</${tag}>`; let p = 0, i;
  while ((i = xml.indexOf(open, p)) >= 0) {
    p = i + open.length;
    if (/[\w.:-]/.test(xml[p] || '')) continue;                          // <cols> is not <c>
    const e = xml.indexOf('>', p); if (e < 0) throw damaged();
    if (xml[e - 1] === '/') { fn(xml.slice(p, e - 1), ''); p = e + 1; continue; }      // <row r="2" ht="30"/>: an empty row that only has a height
    const z = xml.indexOf(close, e + 1); if (z < 0) throw damaged();      // never the first half of a sheet
    fn(xml.slice(p, e), xml.slice(e + 1, z)); p = z + close.length;
  }
}
const textOf = (xml: any) => { let s = ''; each(xml, 't', (_: any, body: string) => { s += body; }); return xmlText(s); };
const colNumber = (ref: string) => { let n = 0; for (const ch of String(ref).replace(/\d+/g, '').toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
const inTime = (until: number) => { if (Date.now() > until) throw new Error(`Reading the file took longer than ${LIMITS.ms / 1000} seconds. Upload a smaller file.`); };
/** The parts every sheet needs: the workbook, its sheets in order, the shared texts. */
function workbook(buf: Buffer) {
  const partOf = readZip(buf);
  const wb = partOf('xl/workbook.xml', LIMITS.small);
  if (!wb) throw new Error('No workbook found in this .xlsx file.');
  const rels = partOf('xl/_rels/workbook.xml.rels', LIMITS.small);
  const target = (id: string) => {
    const m = rels && new RegExp(`<Relationship\\b[^<>]*Id="${id.replace(/[^\w]/g, '\\$&')}"[^<>]*>`).exec(rels), t = m && /Target="([^"]+)"/.exec(m[0]);
    return t ? (t[1].startsWith('/') ? t[1].slice(1) : 'xl/' + t[1].replace(/^\.\//, '')) : '';
  };
  const ss: string[] = [], until = Date.now() + LIMITS.ms;
  const sst = partOf('xl/sharedStrings.xml');
  if (sst) each(sst, 'si', (_: any, body: any) => { if (!(ss.push(textOf(body)) & 1023)) inTime(until); });
  return { partOf, wb, target, ss };
}
/** dates (openFile only): which cell styles are dates → the text of that day. */
function rowsOf(xml: any, ss: any[], dates: any) {
  const rows: any[] = [], until = Date.now() + LIMITS.ms; let cells = 0, last = 0;
  const count = (n: number) => { cells += n; if (cells > LIMITS.cells) throw tooMany(`${many(LIMITS.cells)} cells`); };
  each(xml, 'row', (attrs: string, inner: any) => {
    const n = Number((/\br="(\d+)"/.exec(attrs) || [])[1]) || last + 1, v: any[] = [];
    if (n > LIMITS.rows || rows.length >= LIMITS.rows) throw tooMany(`${many(LIMITS.rows)} rows`);
    if (!(rows.length & 255)) inTime(until);
    last = n;
    let k = 0;
    each(inner, 'c', (at: string, body: any) => {
      count(1); if (!(++k & 1023)) inTime(until);
      const ref = (/\br="([A-Z]+)\d+"/.exec(at) || [])[1], t = (/\bt="([^"]+)"/.exec(at) || [])[1] || 'n', col = ref ? colNumber(ref) : v.length;
      if (!(col < LIMITS.cols)) throw tooMany(`${many(LIMITS.cols)} columns, the most that Excel allows`);
      const from = body.indexOf('<v>'), to = from < 0 ? -1 : body.indexOf('</v>', from), vv = to < 0 ? undefined : body.slice(from + 3, to);
      let val: any = '';
      if (t === 's') val = ss[Number(vv)] ?? '';
      else if (t === 'inlineStr') val = textOf(body);
      else if (t === 'b') val = vv === '1';
      else if (t === 'str' || t === 'e' || (t === 'd' && dates)) val = vv === undefined ? '' : xmlText(vv);
      else val = vv === undefined ? '' : Number(vv);
      if (dates && t === 'n' && typeof val === 'number') val = dates(val, Number((/\bs="(\d+)"/.exec(at) || [])[1]));
      if (col > v.length) count(col - v.length);                      // the empty cells in front of it take memory too
      while (v.length < col) v.push('');
      v[col] = val;
    });
    rows.push({ n, v });
  });
  return rows;
}
function readXlsx(buf: Buffer) {
  const { partOf, wb, target, ss } = workbook(buf);
  const sheet1 = /<sheet\b[^<>]*\br:id="([^"]+)"/.exec(wb);
  const xml = partOf((sheet1 && target(sheet1[1])) || 'xl/worksheets/sheet1.xml');
  if (!xml) throw new Error('The first sheet of this .xlsx file could not be read.');
  return rowsOf(xml, ss, null);
}
/** Is this number format a date? Texts in quotes, [colours] and escaped signs do not count. */
function isDateFormat(id: number, code: string | undefined) {
  if (code === undefined) return (id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58);
  const c = code.replace(/&quot;/g, '"').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
  return /[dy]|mmm/i.test(c) && !/[#0?]/.test(c.replace(/ss\.0+/i, ''));
}
function dateReader(partOf: Fn, wb: string) {
  const st = partOf('xl/styles.xml', LIMITS.small) || '', codes: Dict = {};
  for (const m of st.matchAll(/<numFmt\b[^<>]*>/g)) { const id = /numFmtId="(\d+)"/.exec(m[0]), code = /formatCode="([^"]*)"/.exec(m[0]); if (id && code) codes[id[1]] = code[1]; }
  let xfs = ''; each(st, 'cellXfs', (_: any, body: any) => { xfs = xfs || body; });
  const isDate = [...xfs.matchAll(/<xf\b[^<>]*>/g)].map((m) => { const id = Number((/numFmtId="(\d+)"/.exec(m[0]) || [])[1] || 0); return isDateFormat(id, codes[id]); });
  const shift = /<workbookPr\b[^>]*date1904="(1|true)"/.test(wb) ? 1462 : 0;      // files from old Mac versions count from 1904
  return (x: number, style: number) => {
    if (!isDate[style] || !(x >= 1 && x + shift < 2958466)) return x;              // below 1 = a time without a day
    return new Date(Date.UTC(1899, 11, 30) + Math.round((x + shift) * 86400) * 1000).toISOString().slice(0, Math.abs(x % 1) > 1e-6 ? 19 : 10).replace('T', ' ');
  };
}
function openXlsx(buf: Buffer) {
  const { partOf, wb, target, ss } = workbook(buf);
  const dates = dateReader(partOf, wb);
  const sheets = [...wb.matchAll(/<sheet\b[^<>]*>/g)].map((m) => ({ name: xmlText((/\bname="([^"]*)"/.exec(m[0]) || [])[1] || ''),
    hidden: /\bstate="(hidden|veryHidden)"/.test(m[0]), part: target((/\br:id="([^"]+)"/.exec(m[0]) || [])[1] || '') })).filter((s) => !/chartsheets\//.test(s.part));
  if (!sheets.length) throw new Error('No sheet found in this .xlsx file.');
  const read = (i: number) => {
    const xml = partOf(sheets[i].part || 'xl/worksheets/sheet1.xml');
    if (!xml) throw new Error(`The sheet "${sheets[i].name}" could not be read.`);
    const merges: any[] = [], at = xml.indexOf('<mergeCells');
    if (at >= 0) for (const m of xml.slice(at).matchAll(/<mergeCell\b[^<>]*?\bref="([A-Z]{1,3})(\d+):([A-Z]{1,3})(\d+)"/g)) {
      if (merges.push({ c1: colNumber(m[1]), r1: +m[2], c2: colNumber(m[3]), r2: +m[4] }) > LIMITS.merges) throw tooMany(`${many(LIMITS.merges)} merged cells`);
    }
    return { rows: rowsOf(xml, ss, dates), merges };
  };
  return { kind: 'xlsx', sheets: sheets.map((s) => ({ name: s.name, hidden: s.hidden })), read };
}
const isXlsx = (buf: Buffer, fileName: string) => {
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0xe011cfd0) throw new Error('.xls files are not supported. Save as .xlsx or .csv and upload again.');
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) return true;
  if (/\.xlsx$/i.test(fileName)) throw new Error('The file is not a valid .xlsx file.');
  return false;
};
function parseFile(buf: Buffer, fileName: string) { return isXlsx(buf, fileName) ? readXlsx(buf) : parseCsv(buf.toString('utf8')); }
function openFile(buf: Buffer, fileName: string) {
  if (isXlsx(buf, fileName)) return openXlsx(buf);
  const text = buf.toString('utf8');
  return { kind: 'csv', sheets: [] as any[], read: () => ({ rows: parseCsv(text, separatorOf(text)), merges: [] as any[] }) };
}

export { parseFile, openFile, LIMITS };
