// connect-folder.ts — «All files of a folder» for the Excel 365 / SharePoint connection (23.12.2026): every file of ONE
// folder whose name fits a pattern (sales-*.xlsx) is read through Microsoft Graph and stacked into one table, with the
// columns _file and _modified. Used by dixi-connect.mjs (the reading), connectors.js (check of the form, the page).
//
// Rules:
//   1. ALL OR NOTHING. A file that fits the pattern and cannot be read, or has other columns, stops the load with a sentence
//      that names it. Only Excel's own temporary files (~$…) are left out. A total over «most of the files» looks right and is not.
//   2. THE TOKEN GOES TO GRAPH ONLY. The pasted link is never opened: it travels to Graph as a parameter. Next-page links must
//      lie under the Graph address; a download redirect is followed without the token, and only to Microsoft's file hosts.
//      Download addresses hold a temporary key: messages name the host, never the address.
//   3. What is only for the owner (file names, counts) comes back in `folder`, which JSON leaves out: `meta` is kept in
//      the report's data and would tell a reader with row-level security the names of files outside their rows.

import type { Dict } from '../types/core.js';
const MODE = 'folder', DEFAULT_PATTERN = '*.xlsx', FILE_COL = '_file', TIME_COL = '_modified';
const AT_ONCE = 4;                      // downloads at a time: Graph limits workbook calls per app
const MAX_TRIES = 6, MAX_DEPTH = 10, MAX_FOLDERS = 500, MAX_ENTRIES = 20000;
const LOAD_MS = 60 * 60_000;            // a wait Microsoft asks for may not go past this
const READABLE = /\.(xlsx|xlsm|xlsb|csv|txt)$/i;
const FILE_HOSTS = ['sharepoint.com', 'sharepoint.us', 'sharepoint-mil.us', 'sharepoint.cn', 'sharepoint.de', '1drv.com', 'onedrive.com', 'onedrive.live.com',
  'livefilestore.com', 'microsoftpersonalcontent.com', 'svc.ms'];

const sleep = (ms: number | undefined) => new Promise<void>((r) => setTimeout(r, ms));
const quote = (x: string) => `"${x}"`;
/** «"a", "b", "c" and 4 more» */
const some = (list: any[], n: number) => list.slice(0, n).map(quote).join(', ') + (list.length > n ? ` and ${list.length - n} more` : '');
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ── the form (main process) ───────────────────────────────────────────────────────────────────────
/** Limits set by the administrator; the query's process does not see the environment, so they travel with the connection. */
function limits() {
  const n = (k: string, d: number) => { const v = Number(process.env[k]); return v > 0 ? v : d; };
  return { _maxFiles: n('DIXI_FOLDER_MAX_FILES', 500), _maxMb: n('DIXI_FOLDER_MAX_MB', 500) };
}
/** Checks and tidies the folder fields of a connection; returns an error sentence or ''. One file = no folder field is kept. */
function check(config: any) {
  const mode = config.readMode || 'file';
  if (mode !== MODE) {
    for (const k of ['readMode', 'filePattern', 'subfolders', 'missingColumns']) delete config[k];
    return mode === 'file' ? '' : 'Excel 365: choose "One file" or "All files of a folder".';
  }
  config.filePattern = config.filePattern || DEFAULT_PATTERN;
  if (config.filePattern.length > 200 || /[\\/]/.test(config.filePattern)) return 'File name pattern: a file name without folders, e.g. sales-*.xlsx.';
  if (config.subfolders !== 'yes') delete config.subfolders;
  if (config.missingColumns !== 'empty') delete config.missingColumns;
  return '';
}

// ── names and links ───────────────────────────────────────────────────────────────────────────────
/** Simple wildcards: * = any characters, ? = one. Capital letters do not matter, like in SharePoint. Walks the name once with
 *  one step back, so no pattern can make it slow. */
function matches(pattern: any, name: string) {
  const p = [...String(pattern).normalize('NFC').toLowerCase()], s = [...String(name).normalize('NFC').toLowerCase()];
  let i = 0, j = 0, star = -1, from = 0;
  while (j < s.length) {
    if (p[i] === '*') { star = i++; from = j; }
    else if (i < p.length && (p[i] === '?' || p[i] === s[j])) { i++; j++; }
    else if (star >= 0) { i = star + 1; j = ++from; }
    else return false;
  }
  while (p[i] === '*') i++;
  return i === p.length;
}
/** The address bar of a library shows a VIEW (…/Forms/AllItems.aspx?id=%2Fsites%2F…): the folder is in its `id`. */
function folderLink(link: any) {
  try {
    const u = new URL(link), id = u.searchParams.get('id') || u.searchParams.get('RootFolder');
    if (id && id.startsWith('/') && !id.startsWith('//')) return u.origin + id.split('/').map(encodeURIComponent).join('/');
  } catch (e) { /* Graph will say that it is not a link */ }
  return link;
}
const shareId = (link: any) => 'u!' + Buffer.from(link).toString('base64').replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-');

// ── Microsoft Graph, carefully ────────────────────────────────────────────────────────────────────
const isLocal = (h: string) => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(h);
/** Seconds of a Retry-After header (a number or a date), or null. */
function retryAfter(v: string | null) {
  if (!v) return null;
  const s = /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : (Date.parse(v) - Date.now()) / 1000;
  return Number.isFinite(s) ? Math.max(0, s) : null;
}
function client(graph: string, token: any, deadline: number) {
  const base = new URL(graph.replace(/\/+$/, '') + '/');
  if (base.protocol !== 'https:' && !isLocal(base.hostname)) throw new Error('Microsoft Graph address (DIXI_GRAPH_URL) must start with https://');
  const parse = (u: any, from?: any) => { try { return new URL(u, from); } catch (e) { throw new Error('Microsoft Graph returned an address that is not valid.'); } };
  let pauseUntil = 0;                   // «too many requests» is about the whole app: every download waits, not only this one

  async function send(url: any, headers: Dict, what: any) {
    for (let i = 1; ; i++) {
      while (pauseUntil > Date.now()) await sleep(pauseUntil - Date.now());
      let res = null, problem = '', wait = 2 ** (i - 1);
      try { res = await fetch(url, { headers, redirect: 'manual' }); }
      catch (e) { problem = `cannot be reached (${(e.cause && e.cause.code) || e.name || 'network error'})`; }
      if (res) {
        if (![429, 502, 503, 504].includes(res.status)) return res;
        await res.text().catch(() => '');
        const asked = retryAfter(res.headers.get('retry-after'));
        if (asked !== null) wait = asked;
        problem = res.status === 429 ? `Microsoft limits the number of requests (HTTP 429)${asked === null ? '' : ` and asks to wait ${Math.ceil(asked)} s`}` : `HTTP ${res.status}`;
      }
      if (i >= MAX_TRIES || Date.now() + wait * 1000 > deadline) throw new Error(`${what}: ${problem}. Try again later${res && res.status === 429 ? ', or read fewer files' : ''}.`);
      if (res && (res.status === 429 || res.status === 503)) pauseUntil = Math.max(pauseUntil, Date.now() + wait * 1000);
      else await sleep(wait * 1000);
    }
  }
  /** A Graph call with the token: only to an address under the Graph address. */
  function call(url: any, what: any) {
    const u = parse(url);
    if (u.origin !== base.origin || !u.pathname.startsWith(base.pathname) || u.username || u.password) {
      throw new Error(`${what}: the answer points to another address (${u.host}). It was not opened, because the access token is only for Microsoft Graph.`);
    }
    return send(u.href, { authorization: `Bearer ${token}` }, what);
  }
  return {
    async json(url: string, what: string) {
      const res = await call(url, what), text = await res.text();
      let j = null;
      try { j = JSON.parse(text); } catch (e) { /* not JSON */ }
      if (!res.ok) throw new Error(`${what}: HTTP ${res.status}${j && j.error && j.error.message ? ' — ' + String(j.error.message).slice(0, 300) : ''}`);
      if (!j) throw new Error(`${what}: response is not JSON`);
      return j;
    },
    async text(url: any, what: any) {
      let res = await call(url, what), at = url;
      for (let hop = 0; res.status >= 300 && res.status < 400; hop++) {
        const u = parse(res.headers.get('location') || '', at);
        const known = u.protocol === 'https:' && !u.port && FILE_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith('.' + h));
        if (hop >= 3 || !(known || u.origin === base.origin)) throw new Error(`${what}: the download is redirected to ${u.host}, which is not a Microsoft file address. It was not opened.`);
        await res.text().catch(() => '');
        at = u.href;
        res = await send(at, {}, what);                            // the address itself is the key: no token here
      }
      if (!res.ok) throw new Error(`${what}: HTTP ${res.status}`);
      const text = await res.text();
      // U+FFFD = bytes that are not UTF-8: names would be stored damaged, and look like other names.
      if (text.includes('\uFFFD')) throw new Error('the text is not saved as UTF-8. In Excel, save it as "CSV UTF-8".');
      return text;
    },
  };
}

// ── listing ───────────────────────────────────────────────────────────────────────────────────────
/** All files that fit the pattern, sorted by path: { files: [{ id, path, name, size, modified }], subfolders } */
async function list(g: Dict, drive: string, root: string, config: Dict) {
  const files: any[] = [], ids = new Set([root]), queue = [{ id: root, path: '', depth: 0 }], deep = config.subfolders === 'yes', pattern = config.filePattern || DEFAULT_PATTERN;
  let seen = 0, subfolders = 0, bytes = 0;
  const other: any[] = [];
  for (let q = 0; q < queue.length; q++) {
    const at = queue[q], pages = new Set<any>();
    let url = `${drive}/items/${encodeURIComponent(at.id)}/children?$top=200&$select=id,name,size,file,folder,remoteItem,lastModifiedDateTime`;
    while (url) {
      if (pages.has(url)) throw new Error('Excel 365 (folder): Microsoft Graph returned the same page of the file list twice. Try again.');
      pages.add(url);
      const j = await g.json(url, `Excel 365 (folder${at.path ? ' ' + quote(at.path) : ''})`);
      if (!Array.isArray(j.value)) throw new Error('Excel 365 (folder): the file list cannot be read.');
      for (const x of j.value) {
        const name = String(x.name || ''), path = at.path + name;
        if (++seen > MAX_ENTRIES) throw new Error(`The folder has more than ${MAX_ENTRIES} files and folders. Choose a smaller folder.`);
        // The list moves while it is read page by page: a file added meanwhile pushes another one onto the next page as well.
        if (!x.id) throw new Error('Excel 365 (folder): the file list cannot be read.');
        if (ids.has(String(x.id))) continue;
        ids.add(String(x.id));
        if (x.folder || (x.remoteItem && x.remoteItem.folder)) {
          subfolders++;
          if (!deep) continue;
          if (!x.folder) throw new Error(`The folder contains ${quote(path)}, a shortcut to a folder in another place. Shortcuts are not read. Add a connection for that folder, or turn off subfolders.`);
          if (at.depth >= MAX_DEPTH || queue.length >= MAX_FOLDERS) throw new Error(`The folder has more than ${MAX_FOLDERS} subfolders or ${MAX_DEPTH} levels. Choose a smaller folder.`);
          queue.push({ id: String(x.id), path: path + '/', depth: at.depth + 1 });
          continue;
        }
        if (name.startsWith('~$') || !matches(pattern, name)) continue;    // ~$ = the lock file Excel writes next to an open workbook
        if (!x.file || !READABLE.test(name)) { other.push(path); continue; }
        if (x.size === 0) throw new Error(`File ${quote(path)} is empty (0 bytes). Remove it or save it again.`);
        bytes += Number(x.size) || 0;
        files.push({ id: String(x.id), path, name, modified: String(x.lastModifiedDateTime || '') || null });
      }
      url = j['@odata.nextLink'] || '';
    }
  }
  if (other.length) throw new Error(`${some(other, 3)} ${other.length === 1 ? 'fits' : 'fit'} the pattern ${quote(pattern)} but ${other.length === 1 ? 'is' : 'are'} not an Excel workbook (.xlsx, .xlsm, .xlsb) or a CSV file. Change the pattern, e.g. *.xlsx.`);
  if (!files.length) throw new Error(`No file in the folder fits the pattern ${quote(pattern)}.${subfolders && !deep ? ` The folder has ${plural(subfolders, 'subfolder')}, which are not read.` : ''}`);
  const maxFiles = config._maxFiles || 500, maxMb = config._maxMb || 500;
  if (files.length > maxFiles) throw new Error(`${files.length} files fit the pattern; the limit is ${maxFiles}. Use a narrower pattern, or ask an administrator to raise DIXI_FOLDER_MAX_FILES.`);
  if (bytes > maxMb * 1048576) throw new Error(`The files have ${Math.ceil(bytes / 1048576)} MB together; the limit is ${maxMb} MB. Use a narrower pattern, or ask an administrator to raise DIXI_FOLDER_MAX_MB.`);
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files, subfolders };
}

// ── one file → its columns; all files → one table ─────────────────────────────────────────────────
const blank = (v: string | null | undefined) => v === '' || v === null || v === undefined;
/** The first row holds the names. Columns are matched BY NAME, so a name must be there, once: «column 5» of two files need not mean
 *  the same thing (the one-file source can number them, here that could add up different things). */
function tableOf(grid: any[]) {
  const header = (grid[0] || []).map((x: any) => String(x ?? '').trim().normalize('NFC')), rows = grid.slice(1).filter((r: any[]) => r.some((v: any) => !blank(v)));
  if (!header.some(Boolean)) throw new Error('the first row has no column names.');
  const width = rows.reduce((n: number, r: any) => Math.max(n, r.length), header.length), cols: any[] = [];
  for (let i = 0; i < width; i++) {
    if (header[i]) { cols.push({ name: header[i], i }); continue; }
    if (rows.some((r: any[]) => !blank(r[i]))) throw new Error(`column ${i + 1} has values but no name in the first row.`);
  }
  const names = new Set<any>();
  for (const c of cols) {
    if (names.has(c.name)) throw new Error(`the column name ${quote(c.name)} is used twice.`);
    if ([FILE_COL, TIME_COL].includes(c.name.toLowerCase())) throw new Error(`the column name ${quote(c.name)} is reserved. Dixi adds ${FILE_COL} and ${TIME_COL}.`);
    names.add(c.name);
  }
  return { cols, rows };
}
/** What a column holds in one file: any of 'number', 'date', 'text'. */
function kindsOf(rows: any, i: string | number) {
  const kinds = new Set<any>();
  for (const r of rows) {
    const v = r[i];
    if (!blank(v)) kinds.add(typeof v === 'number' ? 'number' : typeof v === 'string' && /^\d{4}-\d\d-\d\d($|[T ])/.test(v) ? 'date' : 'text');
  }
  return [...kinds];
}
const KIND: Dict = { date: 'dates', number: 'numbers', text: 'text' };
/** A name as a person reads it: capital letters and the kind and number of spaces (double, line break, non-breaking, zero width) do not count. */
const asRead = (n: string) => n.replace(/[\s\u200b-\u200d\u2060]+/g, ' ').trim().toLowerCase();
/** parts: [{ file, cols, rows }] in the order of the files → { columns, rows, missing, warnings }. Empties `parts` as it goes: the
 *  cells are not held twice. */
function stack(parts: any[], missingOk: boolean) {
  // The columns most files have are the right ones: with one odd file, the message names that file and not the eleven others.
  const same = new Map(), key = (p: Dict) => JSON.stringify(p.cols.map((c: Dict) => c.name).sort());
  for (const p of parts) { const k = key(p); same.set(k, (same.get(k) || 0) + 1); }
  const most = Math.max(...same.values()), ref = parts.find((p: any) => same.get(key(p)) === most);
  const refNames = ref.cols.map((c: Dict) => c.name), names = refNames.slice(), known = new Set<any>(names);
  const odd: any[] = [];
  for (const p of parts) {
    const own = new Set<any>(p.cols.map((c: Dict) => c.name)), missing = refNames.filter((n: any) => !own.has(n)), more = p.cols.map((c: Dict) => c.name).filter((n: any) => !refNames.includes(n));
    if (missing.length || more.length) odd.push({ p, missing, more });
    if (missing.length === refNames.length) throw new Error(`File ${quote(p.file.path)} has no column in common with ${quote(ref.file.path)}. Its columns: ${some([...own], 8)}. Check the sheet, the range and the pattern.`);
    for (const n of more) if (!known.has(n)) { known.add(n); names.push(n); }
  }
  // Before the odd files: «missing "net sales", additional "net sales"» helps nobody when the difference is a space that looks like one.
  const read = new Map();
  for (const n of names) {
    const l = asRead(n), where = (x: any) => `${quote(x)} (${quote(parts.find((p: Dict) => p.cols.some((c: Dict) => c.name === x)).file.path)})`;
    if (read.has(l)) throw new Error(`The columns ${where(read.get(l))} and ${where(n)} differ only in capital letters or spaces (also a double space, a line break or a non-breaking space). Use one spelling in all files.`);
    read.set(l, n);
  }
  if (odd.length && !missingOk) {
    const o = odd[0], what = [o.missing.length ? `missing ${some(o.missing, 8)}` : '', o.more.length ? `additional ${some(o.more, 8)}` : ''].filter(Boolean).join('; ');
    throw new Error(`File ${quote(o.p.file.path)} does not have the same columns as ${quote(ref.file.path)}: ${what}.${odd.length > 1 ? ` Other files that differ: ${some(odd.slice(1).map((x) => x.p.file.path), 3)}.` : ''}`
      + ' Correct the file, or set "Missing columns" to "Stay empty" in the connection.');
  }
  // Excel keeps a date as a number: a file whose date column lost its format would put 46023 between the dates.
  const warnings: any[] = [], missing: any[] = [], types = new Map();
  for (const n of names) {
    const first: Dict = {}, SAME = 'Give the column the same cell format in all rows and files.';
    let without = 0, mixed = '';
    for (const p of parts) {
      const c = p.cols.find((x: Dict) => x.name === n);
      if (!c) { without++; continue; }
      const ks = kindsOf(p.rows, c.i);
      if (ks.includes('date') && ks.includes('number')) throw new Error(`Column ${quote(n)} holds dates and plain numbers in ${quote(p.file.path)}. ${SAME}`);
      if (ks.length > 1 && !mixed) mixed = `Column ${quote(n)} mixes ${ks.map((k) => KIND[k]).join(' and ')} in ${quote(p.file.path)}.`;
      for (const k of ks) if (!first[k]) first[k] = p.file.path;
    }
    if (first.date && first.number) throw new Error(`Column ${quote(n)} holds dates in ${quote(first.date)} but plain numbers in ${quote(first.number)}. ${SAME}`);
    const kinds = Object.keys(first);
    if (kinds.length > 1) warnings.push(mixed || `Column ${quote(n)} holds ${kinds.map((k) => `${KIND[k]} in ${quote(first[k])}`).join(' but ')}.`);
    if (without) missing.push({ column: n, files: without });
    types.set(n, kinds.length === 1 && first.number ? 'number' : 'string');
  }
  const rows: any[] = [];
  for (const p of parts) {
    const at = names.map((n: any) => { const c = p.cols.find((x: Dict) => x.name === n); return c ? c.i : -1; });
    for (const r of p.rows) {
      const o: Dict = {};
      for (let k = 0; k < names.length; k++) { const v = at[k] < 0 ? null : r[at[k]]; o[names[k]] = blank(v) ? null : v; }
      o[FILE_COL] = p.file.path; o[TIME_COL] = p.file.modified;
      rows.push(o);
    }
    p.rows = [];
  }
  const columns = names.concat(FILE_COL, TIME_COL).map((name: any) => ({ name, type: types.get(name) || 'string' }));
  return { columns, rows, missing, warnings };
}

/** The driver. `readGrid(g, base, name, range)` reads one workbook or CSV into rows of cells (dixi-connect.mjs, the same code as for one
 *  file). testMs (only the connection test gives it) = stop starting files after this long and say so; a load never stops half-way. */
async function read({ config, req, token, graph, readGrid, maxRows, testMs }: Dict) {
  if (req.header === false) throw new Error('A folder needs column names in the first row of every file. Remove "header": false from the query.');
  const G = graph.replace(/\/+$/, ''), started = Date.now(), g = client(G, token, started + (testMs || LOAD_MS));
  const item = await g.json(`${G}/shares/${shareId(folderLink(String(config.fileUrl || '').trim()))}/driveItem?$select=id,name,parentReference,file,folder`, 'Excel 365 (folder)');
  if (item.file) throw new Error(`The link opens the file ${quote(item.name)}, not a folder. Paste the link of the folder, or choose "One file".`);
  const driveId = item.parentReference && item.parentReference.driveId;
  if (!item.folder || !driveId) throw new Error('Excel 365: no folder found for this link. Check the link and the access of the signed-in account.');
  const drive = `${G}/drives/${encodeURIComponent(driveId)}`;
  const { files, subfolders } = await list(g, drive, String(item.id), config);

  const parts: any[] = [];
  let next = 0, total = 0, failed: any = null;
  const worker = async () => {
    while (!failed && next < files.length && !(testMs && next && Date.now() - started > testMs)) {
      const n = next++, file = files[n];
      try {
        const t = tableOf(await readGrid(g, `${drive}/items/${encodeURIComponent(file.id)}`, file.name, req.range || config.range));
        total += t.rows.length;
        if (total > maxRows) throw Object.assign(new Error(`The files have over ${maxRows} rows together. Use a narrower pattern.`), { all: true });
        parts[n] = Object.assign({ file }, t);
      } catch (e) { if (!failed) failed = e.all ? e : new Error(`File ${quote(file.path)}: ${e.message}`); }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  if (failed) throw failed;
  const done = parts.filter(Boolean), t = stack(done, config.missingColumns === 'empty');
  const folder = { files: files.length, read: done.length, names: files.slice(0, 5).map((f) => f.path), rows: t.rows.length, columns: t.columns.map((c: Dict) => c.name),
    missing: t.missing, warnings: t.warnings, subfolders: config.subfolders === 'yes' ? 0 : subfolders };
  return Object.defineProperty({ columns: t.columns, rows: t.rows, meta: {} as Dict }, 'folder', { value: folder, enumerable: false });
}
/** Lines for the build log. */
const logLines = (f: Dict) => [`${plural(f.files, 'file')} in the folder: ${some(f.names, 5)}${f.files > f.names.length ? ` and ${f.files - f.names.length} more` : ''}`]
  .concat(f.missing.map((m: Dict) => `column ${quote(m.column)} is missing in ${plural(m.files, 'file')} and stays empty there`), f.warnings);

// ── the Connections page ──────────────────────────────────────────────────────────────────────────
// Part of the page's script (connectors.js); `when: 'folder'` = shown only while the form says «All files of a folder».
const PAGE_JS = `
var FOLDER_FIELDS = [['filePattern','File name pattern','sales-*.xlsx',{when:'folder',hint:'* = any characters, ? = one character. If empty: *.xlsx. Every file must have the same column names, in the first row. Files with title rows, totals or one column per month: use Data entry with cleaning steps. Dixi adds the columns _file and _modified.'}],
  ['subfolders','Subfolders','',{when:'folder',opts:[['no','Do not read'],['yes','Read too']]}],
  ['missingColumns','Missing columns','',{when:'folder',opts:[['stop','Stop the load and name the file'],['empty','Stay empty']]}]];
function folderForm(){
  var m = document.getElementById('f_readMode'), on = !!m && m.value === 'folder';
  Array.prototype.forEach.call(document.querySelectorAll('#fFields [data-when]'), function(el){ el.hidden = !on; });
  if (!m) return;
  document.querySelector('label[for="f_fileUrl"] span').textContent = on ? 'Folder link' : 'File link';
  document.getElementById('f_fileUrl').placeholder = on ? 'https://contoso.sharepoint.com/:f:/… ("Copy link" on the folder)' : 'https://contoso.sharepoint.com/:x:/… ("Copy link" in Excel or OneDrive)';
}
/** What a test of a folder found: files, rows, columns, and what to look at. */
function folderFound(f){
  if (!f) return '';
  var no = function(x){ return '<span translate="no">'+esc(x)+'</span>'; }, line = function(x, c){ return '<div class="'+(c || 'note')+'">'+x+'</div>'; };
  return line('<span>'+(f.files === 1 ? '1 file fits the pattern' : f.files+' files fit the pattern')+'</span>: '+no(f.names.join(', ')+(f.files > f.names.length ? ', …' : '')))
    + (f.read < f.files ? line('<span>This test had time for '+f.read+' of '+f.files+' files. A refresh reads all of them.</span>', 'warn amber') : '')
    + line('<span>'+f.rows+' rows</span> · <span>'+f.columns.length+' columns</span>: '+no(f.columns.join(', ')))
    + f.missing.map(function(m){ return line('<span>Empty where missing</span>: '+no(m.column)+' (<span>'+(m.files === 1 ? '1 file' : m.files+' files')+'</span>)'); }).join('')
    + (f.subfolders ? line('<span>'+(f.subfolders === 1 ? '1 subfolder is not read.' : f.subfolders+' subfolders are not read.')+'</span>') : '')
    + f.warnings.map(function(w){ return line(esc(w), 'warn amber'); }).join('');
}`;

export { MODE, check, limits, matches, folderLink, client, stack, tableOf, read, logLines, PAGE_JS };
