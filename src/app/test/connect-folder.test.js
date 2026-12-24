// Excel 365 / SharePoint, «All files of a folder»: many files as one table, or a sentence that names the file. Microsoft is a stand-in
// HTTP server here (DIXI_GRAPH_URL, the switch for national clouds): nothing in this file has met the real service.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http'), crypto = require('node:crypto'), zlib = require('node:zlib');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { pathToFileURL } = require('node:url');
const F = require('../datasources/connect-folder.js');

const APP = path.join(__dirname, '..'), TOKEN = 'access-token-1', LINK = 'https://harborlane.sharepoint.com/:f:/s/finance/Sales';
let G = null, other = null, runQuery = null;
/** A folder is a list of files: { name, grid | csv, fmt, … }, { name, folder: [...] }. */
let D = null;
const fresh = (files, more) => Object.assign({ files, log: [], page: 200, active: 0, top: 0, ids: new Map() }, more);
const listen = (h) => new Promise((ok) => { const s = http.createServer(h); s.listen(0, '127.0.0.1', () => ok(Object.assign(s, { at: `http://127.0.0.1:${/** @type {any} */ (s.address()).port}` }))); });

async function graph(req, res) {
  const u = new URL(req.url, G.at), p = decodeURIComponent(u.pathname);
  D.log.push({ p, auth: req.headers.authorization || '', shares: p.includes('/shares/') ? p : '' });
  const send = (code, o, h) => { res.writeHead(code, Object.assign({ 'content-type': 'application/json' }, h)); res.end(typeof o === 'string' || Buffer.isBuffer(o) ? o : JSON.stringify(o)); };
  if (p.startsWith('/token/')) { D.tokenAsked = true; return send(200, { access_token: TOKEN, expires_in: 3600 }); }
  if (p.startsWith('/download/')) return send(200, D.ids.get(p.slice(10)).csv, { 'content-type': 'text/csv' });
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: { message: 'no token' } });
  if (D.busy && D.busy(p)) return send(429, { error: { message: 'TooManyRequests' } }, { 'retry-after': '1' });
  if (p.startsWith('/v1.0/shares/')) return send(200, D.item || { id: 'root', name: 'Sales', folder: {}, parentReference: { driveId: 'drive 1' } });
  let m = /^\/v1\.0\/drives\/drive 1\/items\/([^/]+)\/children$/.exec(p);
  if (m) {
    const all = m[1] === 'root' ? D.files : D.ids.get(m[1]).folder, from = Number(u.searchParams.get('$skiptoken') || 0);
    const value = all.slice(from, from + D.page).map((f, i) => {
      const id = `${m[1]}-${from + i}`; D.ids.set(id, f);
      return { id, name: f.name, size: f.size === undefined ? 100 : f.size, lastModifiedDateTime: f.at || '2026-12-01T08:00:00Z', ...(f.folder ? { folder: {} } : f.facet || { file: {} }) };
    });
    const next = D.next ? D.next(from) : `${G.at}/v1.0/drives/drive%201/items/${m[1]}/children?$skiptoken=${from + D.page}`;
    return send(200, { value, ...(from + D.page < all.length ? { '@odata.nextLink': next } : {}) });
  }
  m = /^\/v1\.0\/drives\/drive 1\/items\/([^/]+)\/(.+)$/.exec(p);
  const f = m && D.ids.get(m[1]);
  if (!f) return send(404, { error: { message: 'gone' } });
  D.active++; D.top = Math.max(D.top, D.active);
  await new Promise((r) => setTimeout(r, 15));
  D.active--;
  if (m[2] === 'content') return send(302, '', { location: f.location || `${G.at}/download/${m[1]}` });
  if (f.status) return send(f.status, { error: { message: 'The file is locked.' } });
  if (m[2] === 'workbook/worksheets') return send(200, { value: [{ name: 'Second', position: 1 }, { name: 'Data', position: 0 }] });
  if (!m[2].startsWith("workbook/worksheets('Data')")) return send(404, { error: { message: "The requested resource doesn't exist." } });
  return send(200, { values: f.grid, numberFormat: f.fmt || f.grid.map((r) => r.map(() => 'General')), address: 'Data!A1' });
}
const load = (config, req, opts) => runQuery({ id: 'sales', type: 'excel365', config: Object.assign({ readMode: 'folder', fileUrl: LINK, filePattern: 'sales-*.xlsx', _graph: G.at + '/v1.0' }, config),
  secret: { accessToken: TOKEN } }, req || {}, opts);
const H = ['store', 'amount'], book = (name, rows, more) => Object.assign({ name, grid: [H, ...rows] }, more);

test.before(async () => {
  G = await listen(graph);
  other = await listen((q, r) => { other.hits.push(q.headers.authorization || 'no token'); r.end('store,amount\nX,1\n'); }); other.hits = [];
  ({ runQuery } = await import(pathToFileURL(path.join(APP, 'datasources', 'dixi-connect.mjs')).href));
});
test.after(() => { G.close(); other.close(); });

test('wildcards: * and ?, capital letters do not matter, nothing else is special, and no pattern is slow', () => {
  const yes = [['sales-*.xlsx', 'Sales-2026-01.XLSX'], ['*', 'a'], ['s?.csv', 's1.csv'], ['*.xlsx', '.xlsx'], ['a(1)+.csv', 'A(1)+.csv'], ['báo*', 'BA\u0301O CÁO.xlsx'], ['*a*b', 'xaab']];
  const no = [['sales-*.xlsx', 'sales-1.xlsx.bak'], ['s?.csv', 's.csv'], ['a.csv', 'abcsv'], ['', 'a'], ['*a*b', 'ab.c']];
  for (const [p, n] of yes) assert.equal(F.matches(p, n), true, `${p} ~ ${n}`);
  for (const [p, n] of no) assert.equal(F.matches(p, n), false, `${p} !~ ${n}`);
  const t0 = Date.now(); F.matches('*a'.repeat(90) + 'b', 'a'.repeat(400)); assert.ok(Date.now() - t0 < 500);
});

test('all files of all pages become one table; columns are matched by name; the file and its time are added', async () => {
  D = fresh([
    book('sales-02.xlsx', [['North', 5]], { grid: [['amount', 'store'], [5, 'North']], at: '2026-12-02T08:00:00Z' }),
    book('~$sales-02.xlsx', []), { name: 'notes.docx', grid: [] }, { name: 'sales-old', folder: [book('sales-99.xlsx', [['Z', 99]])] },
    book('sales-01.xlsx', [['North', 1], ['', ''], ['South', 2]]), book('Sales-03.xlsx', [['West', null]]),
  ], { page: 2 });
  const r = await load();
  assert.deepEqual(r.columns.map((c) => `${c.name}:${c.type}`), ['store:string', 'amount:number', '_file:string', '_modified:string']);
  assert.deepEqual(r.rows, [
    { store: 'West', amount: null, _file: 'Sales-03.xlsx', _modified: '2026-12-01T08:00:00Z' },
    { store: 'North', amount: 1, _file: 'sales-01.xlsx', _modified: '2026-12-01T08:00:00Z' }, { store: 'South', amount: 2, _file: 'sales-01.xlsx', _modified: '2026-12-01T08:00:00Z' },
    { store: 'North', amount: 5, _file: 'sales-02.xlsx', _modified: '2026-12-02T08:00:00Z' }]);
  assert.equal(r.folder.files, 3); assert.equal(r.folder.subfolders, 1); assert.equal(r.meta.rows, 4);
  assert.ok(!JSON.stringify({ meta: r.meta, all: r }).replace(/"_file":"[^"]*"/g, '').includes('sales-0'), 'file names stay in the rows, where row-level security cuts them');
  assert.equal(D.log.filter((x) => /children$/.test(x.p)).length, 3, 'three pages');
  const share = D.log[0].p.split('/')[3]; assert.equal(Buffer.from(share.slice(2), 'base64url').toString(), LINK);
});

test('subfolders are read when asked, and the path tells two files of the same name apart', async () => {
  D = fresh([book('sales-1.xlsx', [['A', 1]]), { name: '2025', folder: [book('sales-1.xlsx', [['A', 2]]), { name: 'Q1', folder: [book('sales-1.xlsx', [['A', 3]])] }] }]);
  assert.deepEqual((await load({ subfolders: 'yes' })).rows.map((r) => [r._file, r.amount]), [['2025/Q1/sales-1.xlsx', 3], ['2025/sales-1.xlsx', 2], ['sales-1.xlsx', 1]]);
  D.files.push({ name: 'Shared', facet: { remoteItem: { folder: {} } } });
  await assert.rejects(load({ subfolders: 'yes' }), /"Shared", a shortcut to a folder/);
  assert.equal((await load()).rows.length, 1);
});

test('other columns stop the load; the message names the odd file, not the many right ones', async () => {
  const wrong = { name: 'sales-01.xlsx', grid: [['store', 'total'], ['A', 1]] };
  D = fresh([wrong, book('sales-02.xlsx', [['A', 1]]), book('sales-03.xlsx', [['A', 1]])]);
  await assert.rejects(load(), /File "sales-01\.xlsx" does not have the same columns as "sales-02\.xlsx": missing "amount"; additional "total"/);
  const r = await load({ missingColumns: 'empty' });
  assert.deepEqual(r.rows[0], { store: 'A', amount: null, total: 1, _file: 'sales-01.xlsx', _modified: '2026-12-01T08:00:00Z' });
  assert.equal(r.rows[1].total, null);
  assert.deepEqual(r.folder.missing, [{ column: 'amount', files: 1 }, { column: 'total', files: 2 }]);
  // «Stay empty» is not «anything goes».
  D.files[0] = { name: 'sales-01.xlsx', grid: [['title'], ['Cover page']] };
  await assert.rejects(load({ missingColumns: 'empty' }), /"sales-01\.xlsx" has no column in common/);
  D.files[0] = { name: 'sales-01.xlsx', grid: [['Store', 'amount'], ['A', 1]] };
  await assert.rejects(load({ missingColumns: 'empty' }), /"store" \("sales-02\.xlsx"\) and "Store" \("sales-01\.xlsx"\) differ only in capital letters or spaces/);
});

test('one name in two spellings that look the same is refused, not added up in two columns', async () => {
  const g = (name, col) => ({ name, grid: [['store', col], ['A', 1]] });
  for (const other of ['net\u00a0sales', 'net  sales', 'net\nsales', 'Net Sales', 'net sales\u200b']) {
    D = fresh([g('sales-1.xlsx', 'net sales'), g('sales-2.xlsx', other)]);
    for (const missingColumns of ['empty', undefined]) await assert.rejects(load({ missingColumns }), /The columns "net sales" \("sales-1\.xlsx"\) and "[^"]+" \("sales-2\.xlsx"\) differ only in capital letters or spaces/, JSON.stringify(other));
  }
  D = fresh([{ name: 'sales-1.xlsx', grid: [['net sales', 'net\u00a0sales'], [1, 2]] }]);
  await assert.rejects(load(), /differ only in capital letters or spaces/, 'in one file');
  D = fresh([g('sales-1.xlsx', 'net sales'), g('sales-2.xlsx', 'netsales')]);
  assert.equal((await load({ missingColumns: 'empty' })).columns.length, 5, 'no space at all is another name');
});

test('a file that Microsoft lists on two pages is read once; a folder too', async () => {
  const again = (from) => `${G.at}/v1.0/drives/drive%201/items/root/children?$skiptoken=${from + 1}`;      // page 2 starts with the last entry of page 1
  D = fresh([book('sales-1.xlsx', [['A', 1]]), book('sales-2.xlsx', [['B', 2]]), book('sales-3.xlsx', [['C', 4]])], { page: 2, next: again });
  const r = await load();
  assert.deepEqual(r.rows.map((x) => x.amount), [1, 2, 4]); assert.equal(r.folder.files, 3);
  D = fresh([book('sales-1.xlsx', [['A', 1]]), { name: 'old', folder: [book('sales-0.xlsx', [['Z', 8]])] }, book('sales-3.xlsx', [['C', 4]])], { page: 2, next: again });
  assert.deepEqual((await load({ subfolders: 'yes' })).rows.map((x) => x.amount), [8, 1, 4]);
});

test('what cannot be read, or not surely, is an error that names the file', async () => {
  const bad = async (file, re, config) => { D = fresh([book('sales-1.xlsx', [['A', 1]]), file]); await assert.rejects(load(config), re); };
  await bad(book('sales-2.xlsx', [], { status: 423 }), /File "sales-2\.xlsx": .*HTTP 423 — The file is locked/);
  await bad(book('sales-2.xlsx', [], { size: 0 }), /"sales-2\.xlsx" is empty \(0 bytes\)/);
  await bad(book('sales-2.xlsx', [], { grid: [['']] }), /File "sales-2\.xlsx": the first row has no column names/);
  await bad(book('sales-2.xlsx', [], { grid: [['store', 'store', 'amount']] }), /File "sales-2\.xlsx": the column name "store" is used twice/);
  await bad(book('sales-2.xlsx', [], { grid: [['store', 'amount', ''], ['A', 1, 'x']] }), /File "sales-2\.xlsx": column 3 has values but no name/);
  await bad(book('sales-2.xlsx', [], { grid: [['store', 'amount', '_file']] }), /"_file" is reserved/);
  await bad({ name: 'sales-2.pdf' }, /"sales-2\.pdf" fits the pattern "sales-\*" but is not an Excel workbook/, { filePattern: 'sales-*' });
  await bad(book('sales-2.xlsx', []), /No file in the folder fits the pattern "stock-\*"/, { filePattern: 'stock-*' });
  await bad(book('sales-2.xlsx', []), /File "sales-[12]\.xlsx": Excel 365 \(sheet "Jan"\): HTTP 404/, { range: 'Jan!A1:B9' });
  // A column without a name and without values (formatted cells) is not a column.
  D = fresh([book('sales-1.xlsx', [['A', 1]]), book('sales-2.xlsx', [], { grid: [['store', 'amount', ''], ['B', 2, '']] })]);
  assert.equal((await load()).rows.length, 2);
  D.item = { id: 'x', name: 'sales.xlsx', file: {}, parentReference: { driveId: 'drive 1' } };
  await assert.rejects(load(), /opens the file "sales\.xlsx", not a folder/);
  D.item = { id: 'x', name: 'Sales', folder: {}, parentReference: { driveId: 'drive 1' } };
  await assert.rejects(load({ readMode: undefined }), /opens a folder\. Choose "All files of a folder"/);
});

test('dates in one file and plain numbers in another are refused; numbers and text are pointed out', async () => {
  const g = (name, v, fmt) => ({ name, grid: [['day', 'amount'], [v, 1]], fmt: [['@', '@'], [fmt, 'General']] });
  D = fresh([g('sales-1.xlsx', 46023, 'yyyy-mm-dd'), g('sales-2.xlsx', 46054, 'dd/mm/yyyy')]);
  assert.deepEqual((await load()).rows.map((r) => r.day), ['2026-01-01', '2026-02-01']);
  D.files.push(g('sales-3.xlsx', 46082, 'General'));
  await assert.rejects(load(), /Column "day" holds dates in "sales-1\.xlsx" but plain numbers in "sales-3\.xlsx"/);
  const both = { name: 'sales-1.xlsx', grid: [['day', 'amount'], [46023, 1], ['', 2], [46024, 3]], fmt: [['@', '@'], ['yyyy-mm-dd', 'General'], ['General', 'General'], ['General', 'General']] };
  D = fresh([both]);
  await assert.rejects(load(), /Column "day" holds dates and plain numbers in "sales-1\.xlsx"\. Give the column the same cell format/);
  D = fresh([book('sales-1.xlsx', [['A', 1], ['B', 'n/a']]), book('sales-2.xlsx', [['A', 2]])]);
  assert.deepEqual((await load()).folder.warnings, ['Column "amount" mixes numbers and text in "sales-1.xlsx".']);
  D = fresh([book('sales-1.xlsx', [['A', 1]]), book('sales-2.xlsx', [['A', '1.200,5']])]);
  const r = await load();
  assert.equal(r.columns[1].type, 'string'); assert.deepEqual(r.folder.warnings, ['Column "amount" holds numbers in "sales-1.xlsx" but text in "sales-2.xlsx".']);
});

test('CSV files: the download address gets no token, and only Microsoft addresses are followed', async () => {
  D = fresh([{ name: 'sales-1.csv', csv: '\uFEFFstore;amount\nA;1\n' }, { name: 'sales-2.csv', csv: 'amount,store\n2,"B, C"\n' }]);
  assert.deepEqual((await load({ filePattern: '*.csv' })).rows.map((r) => [r.store, r.amount]), [['A', 1], ['B, C', 2]]);
  D.files[1].csv = Buffer.from('store,amount\nCaf\u00e9,1\n', 'latin1');
  await assert.rejects(load({ filePattern: '*.csv' }), /File "sales-2\.csv": the text is not saved as UTF-8/);
  const got = D.log.filter((x) => x.p.startsWith('/download/'));
  assert.equal(got.length, 4); assert.ok(got.every((x) => x.auth === ''));
  for (const to of [`${other.at}/file?tempauth=SECRETKEY`, 'https://sharepoint.com.example.org/x?tempauth=SECRETKEY', 'http://harborlane.sharepoint.com/x?tempauth=SECRETKEY']) {
    D.files[1].location = to;
    await assert.rejects(load({ filePattern: '*.csv' }), (e) => /File "sales-2\.csv": .*not a Microsoft file address/.test(e.message) && !e.message.includes('SECRETKEY'));
  }
  assert.deepEqual(other.hits, []);
});

test('CSV: a quotation mark inside a cell is a character; a quoted cell that never ends is refused', async () => {
  const one = (csv) => { D = fresh([], { item: { id: 'one', name: 'items.csv', file: {}, parentReference: { driveId: 'drive 1' } } }); D.ids.set('one', { csv }); return load({ readMode: undefined, filePattern: undefined }); };
  const many = (csv) => { D = fresh([{ name: 'items.csv', csv }]); return load({ filePattern: '*.csv' }); };
  for (const read of [one, many]) {
    const rows = async (csv) => (await read(csv)).rows.map((r) => [r.item, r.n]);
    assert.deepEqual(await rows('item,n\nPipe 5" long,1\nB,2\nPipe 6" long,3\nE,5\n'), [['Pipe 5" long', 1], ['B', 2], ['Pipe 6" long', 3], ['E', 5]]);
    assert.deepEqual(await rows('item,n\r\n"B, ""C""\nD",1\r\n"",2\r\n"x"y"z,3'), [['B, "C"\nD', 1], [null, 2], ['xy"z', 3]]);
    assert.deepEqual(await rows('item,n\nA, "1,5"\n'), [['A', ' 1,5']], 'a space before the quotation mark, as before');
    await assert.rejects(read('item,n\nA,1\n"B,2\nC,3\n'), read === one ? /^Error: CSV row 3: .*never closed/ : /File "items\.csv": CSV row 3: .*never closed/);
  }
});

test('the token never leaves the Graph address, and the pasted link is never opened', async () => {
  const two = [book('sales-1.xlsx', [['A', 1]]), book('sales-2.xlsx', [['A', 1]])];
  for (const next of [`${other.at}/v1.0/drives/x`, `${G.at}/v1.0/../stolen`, `${G.at.replace('http://', 'http://a:b@')}/v1.0/x`, 'not an address']) {
    D = fresh(two, { page: 1, next: () => next });
    await assert.rejects(load(), /points to another address|not valid/, next);
    assert.ok(!D.log.some((x) => /stolen/.test(x.p)));
  }
  D = fresh(two, { page: 1, next: () => `${G.at}/v1.0/drives/drive%201/items/root/children?$skiptoken=1&x=1` });
  assert.equal((await load()).rows.length, 2);
  D = fresh(two); await load({ fileUrl: other.at.replace('http', 'https') + '/folder' });
  assert.deepEqual(other.hits, []);
  await assert.rejects(load({ _graph: 'http://graph.example.org/v1.0' }), /must start with https/);
  D = fresh(two, { page: 1, next: () => `${G.at}/v1.0/drives/drive%201/items/root/children?$top=200&$select=id,name,size,file,folder,remoteItem,lastModifiedDateTime` });
  await assert.rejects(load(), /same page of the file list twice/);
});

test('«too many requests» waits as asked, for all downloads; few at a time; and gives up with a reason', async () => {
  const many = Array.from({ length: 12 }, (_, i) => book(`sales-${i}.xlsx`, [['A', i]]));
  let left = 2; const t0 = Date.now();
  D = fresh(many, { busy: (p) => /usedRange/.test(p) && left-- > 0 });
  assert.equal((await load()).rows.length, 12);
  assert.ok(Date.now() - t0 >= 950, 'waited'); assert.ok(D.top > 1 && D.top <= 4, `at once: ${D.top}`);
  D = fresh(many, { busy: () => true });
  await assert.rejects(load({}, {}, { testMs: 500 }), /limits the number of requests \(HTTP 429\) and asks to wait 1 s/);
});

test('limits say the number, the limit and what to do', async () => {
  D = fresh([book('sales-1.xlsx', [['A', 1]], { size: 3e6 }), book('sales-2.xlsx', [['A', 1]])]);
  await assert.rejects(load({ _maxFiles: 1 }), /2 files fit the pattern; the limit is 1\. .*DIXI_FOLDER_MAX_FILES/);
  await assert.rejects(load({ _maxMb: 2 }), /3 MB together; the limit is 2 MB/);
  const file = async (g, base, name) => ({ grid: [H, ['A', 1], ['B', 2]] }).grid;
  await assert.rejects(F.read({ config: { fileUrl: LINK, filePattern: '*' }, req: {}, token: TOKEN, graph: G.at + '/v1.0', readGrid: file, maxRows: 3 }), /^Error: The files have over 3 rows together/);
});

test('only a connection test may stop early, and it says how many files it read', async () => {
  D = fresh(Array.from({ length: 9 }, (_, i) => book(`sales-${i}.xlsx`, [['A', i]])));
  const slow = async () => { await new Promise((r) => setTimeout(r, 120)); return [H, ['A', 1]]; };
  const base = { config: { fileUrl: LINK, filePattern: '*' }, token: TOKEN, graph: G.at + '/v1.0', readGrid: slow, maxRows: 99 };
  const part = await F.read({ ...base, req: {}, testMs: 100 });
  assert.equal(part.folder.files, 9); assert.ok(part.folder.read < 9 && part.folder.read === part.rows.length);
  assert.equal((await F.read({ ...base, req: { testMs: 100 } })).rows.length, 9, 'a query in spec.json cannot ask for it');
});

test('the address bar of a library view leads to its folder', () => {
  assert.equal(F.folderLink('https://harborlane.sharepoint.com/sites/f/Docs/Forms/AllItems.aspx?id=%2Fsites%2Ff%2FDocs%2FSales%202026&viewid=1'), 'https://harborlane.sharepoint.com/sites/f/Docs/Sales%202026');
  assert.equal(F.folderLink(LINK), LINK);
  assert.equal(F.folderLink('https://harborlane.sharepoint.com/x?id=//evil.example/x'), 'https://harborlane.sharepoint.com/x?id=//evil.example/x');
});

/** A running Dixi with the stand-in Graph: { call, get, tool, conn, send, until, log(), stop }. */
async function serve() {
  const { freePort } = require('./lib/port.js');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-folder-')), PORT = await freePort(), SECRET = 'proxy-' + process.pid;
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: 'admin@example.com',
    DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', DIXI_GRAPH_URL: G.at + '/v1.0', DIXI_MS_AUTHORITY: G.at + '/token', DIXI_FOLDER_MAX_FILES: '3' });
  let logs = '';
  const child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  const at = `http://127.0.0.1:${PORT}`, as = (who) => ({ 'x-dixi-proxy-secret': SECRET, 'x-remote-user': who || 'admin@example.com' });
  // On Windows a virus scanner may hold a book for a moment, and replacing it fails (a connection test says so with status 200): ask again. A new connection is in memory by then.
  const call = async (p, body, who) => {
    for (let i = 0; ; i++) {
      const r = await fetch(at + p, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: Object.assign({ 'content-type': 'application/json' }, as(who)) }), text = await r.text();
      if (process.platform !== 'win32' || i >= 20 || !/(EPERM|EBUSY)[^"]*rename/.test(text)) { let j = null; try { j = JSON.parse(text); } catch (e) { /* a page */ } return { status: r.status, j }; }
      if (body && body.isNew) body = Object.assign({}, body, { isNew: false });
      await new Promise((ok) => setTimeout(ok, 100));
    }
  };
  const get = async (p, who) => { const r = await fetch(at + p, { headers: as(who) }); return { status: r.status, text: await r.text() }; };
  const tool = async (token, name, args) => (await fetch(at + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).text();
  const conn = (config) => ({ id: 'sales', name: 'Sales', type: 'excel365', isNew: true, config: Object.assign({ authMode: 'app', fileUrl: LINK, tenantId: 't', clientId: 'c' }, config), secret: { clientSecret: 'TOPSECRET99' } });
  const send = async (id, spec) => {
    const raw = Buffer.from(JSON.stringify({ note: 'folder', title: spec.title, files: [{ path: 'spec.json', content: JSON.stringify(spec) }] }));
    const r = await fetch(`${at}/_upload_pkg?id=${id}&seq=1&total=1&sha256=${crypto.createHash('sha256').update(raw).digest('hex')}`, { method: 'POST', body: zlib.gzipSync(raw), headers: as() });
    assert.equal(r.status, 200, await r.text());
  };
  const until = async (id, done) => { let s = null; for (let i = 0; i < 200; i++) { s = (await call('/_status')).j[id]; if (s && done(s)) return s; await new Promise((r) => setTimeout(r, 150)); } throw new Error(`${id}: ${JSON.stringify(s)}\n${logs.slice(-1500)}`); };
  const stop = async () => { child.kill(); await new Promise((r) => setTimeout(r, 300)); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* Windows lock */ } };
  try { for (let i = 0; i < 600; i++) { try { if ((await fetch(at + '/healthz')).ok) break; } catch (e) { /* starting */ } assert.equal(child.exitCode, null, logs); await new Promise((r) => setTimeout(r, 100)); } } catch (e) { await stop(); throw e; }
  return { call, get, tool, conn, send, until, log: () => logs, stop };
}
const MONTHLY = { title: 'Monthly', queries: [{ label: 'data', connection: 'sales', range: '' }] }, person = (id, vai) => ({ kieu: 'nguoi', id, vai, den: '' });
/** Published once from two good files; then one file is wrong and the next run fails. */
async function failing(X, id, spec, people) {
  D = fresh([book('sales-1.xlsx', [['A', 1]]), book('sales-2.xlsx', [['B', 2]])]);
  await X.send(id, spec);
  await X.until(id + '-preview', (s) => s.phase === 'san-sang' && !s.error);
  const p = await X.call('/_pkg_activate', { id, periodOk: true }); assert.equal(p.status, 200, JSON.stringify(p.j));
  await X.until(id, (s) => s.phase === 'san-sang');
  const g = await X.call('/_grants', { id, v: (await X.call('/_cockpit')).j.reports.find((r) => r.id === id).quyenV, ds: [person('admin@example.com', 'chu'), ...people] });
  assert.equal(g.status, 200, JSON.stringify(g.j));
  D.files.push({ name: 'sales-north.xlsx', grid: [['store', 'to\ntal'], ['N', 1]] });               // a line break in a header must not cut the message
  assert.equal((await X.call(`/_rebuild?id=${id}`, { overwrite: true })).status, 200);
  assert.match((await X.until(id, (s) => s.error)).error, /sales-north\.xlsx.*additional "to tal"/);
}

test('through the Connections page: checked, saved, tested, one-file connections as before, no secret in answer or log', async () => {
  const X = await serve(), { call, conn } = X;
  try {
    D = fresh([book('sales-1.xlsx', [['A', 1]]), book('sales-2.xlsx', [['B', 2]])]);
    assert.match((await call('/_connections/test-draft', conn({ readMode: 'folder', filePattern: '../x*' }))).j.error, /a file name without folders/);
    assert.match((await call('/_connections/test-draft', conn({ readMode: 'other' }))).j.error, /choose "One file"/);
    const t = (await call('/_connections/test-draft', conn({ readMode: 'folder', filePattern: 'sales-*.xlsx' }))).j;
    assert.equal(t.ok, true, t.error); assert.ok(D.tokenAsked);
    assert.deepEqual(t.folder, { files: 2, read: 2, names: ['sales-1.xlsx', 'sales-2.xlsx'], rows: 2, columns: ['store', 'amount', '_file', '_modified'], missing: [], warnings: [], subfolders: 0 });
    const kept = (await call('/_connections', conn({ readMode: 'folder', subfolders: 'no', missingColumns: 'stop' }))).j.item;
    assert.deepEqual(kept.config, { readMode: 'folder', fileUrl: LINK, filePattern: '*.xlsx', tenantId: 't', clientId: 'c', authMode: 'app' });
    const again = (await call('/_connections/test', { id: 'sales' })).j;
    assert.equal(again.rows, 2, again.error);
    assert.equal((await call('/_connections/test', { id: 'sales' }, 'reader@example.com')).status, 403);
    // A report reads it with an empty range. When a later run fails, the owner reads which file; a reader only that it failed.
    await failing(X, 'monthly', MONTHLY, [person('reader@example.com', 'xem'), person('editor@example.com', 'sua')]);
    assert.ok(X.log().includes('data: 2 files in the folder: "sales-1.xlsx", "sales-2.xlsx"'), 'the log says which files were read');
    for (const p of ['/_status', '/_cockpit', '/r/monthly']) {
      const r = await X.get(p, 'reader@example.com');
      assert.equal(r.status, 200, p); assert.ok(!r.text.includes('sales-north'), `${p} tells a reader the name of a file`);
      if (p === '/_status') assert.equal(JSON.parse(r.text).monthly.error, 'The last refresh failed.');
    }
    for (const p of ['/_status', '/_cockpit', '/_activity?id=monthly']) assert.ok((await X.get(p, 'editor@example.com')).text.includes('sales-north'), `${p}: an editor who sees every row corrects the file`);
    D.files.pop();
    D.files.push(book('sales-3.xlsx', []), book('sales-4.xlsx', []));
    assert.match((await call('/_connections/test', { id: 'sales' })).j.error, /4 files fit the pattern; the limit is 3/, 'the server setting reaches the query');
    // One file: the folder fields are dropped, the answer is the old one.
    D = fresh([], { item: { id: 'one', name: 'targets.xlsx', file: {}, parentReference: { driveId: 'drive 1' } } }); D.ids.set('one', book('targets.xlsx', [['A', 7]]));
    const one = await call('/_connections', Object.assign(conn({ readMode: 'file', filePattern: 'x', subfolders: 'yes' }), { isNew: false }));
    assert.deepEqual(Object.keys(one.j.item.config).sort(), ['authMode', 'clientId', 'fileUrl', 'tenantId']);
    const o = (await call('/_connections/test', { id: 'sales' })).j;
    assert.deepEqual([o.columns, o.sample, o.folder], [[{ name: 'store', type: 'string' }, { name: 'amount', type: 'number' }], [{ store: 'A', amount: 7 }], undefined]);
    const all = JSON.stringify((await call('/_connections')).j) + X.log();
    for (const s of ['TOPSECRET99', TOKEN]) assert.ok(!all.includes(s), s);
  } finally { await X.stop(); }
});

test('row rules limit an editor too: that a run failed, not why, on every page and for their AI assistant', async () => {
  const X = await serve(), { call } = X, WHO = 'editor@example.com', out = /sales-(north|1|2)|to tal/;
  try {
    assert.equal((await call('/_connections', X.conn({ readMode: 'folder' }))).status, 200);
    await failing(X, 'monthly', Object.assign({ rls: { dimension: 'store', datasets: { data: 'store' } } }, MONTHLY), [person(WHO, 'sua')]);
    // A draft that fails for the same reason.
    await X.send('monthly', Object.assign({ rls: { dimension: 'store', datasets: { data: 'store' } } }, MONTHLY, { title: 'Monthly 2' }));
    assert.match((await X.until('monthly-preview', (s) => s.error)).error, /sales-north/);
    for (const p of ['/_status', '/_cockpit', '/r/monthly', '/r/monthly-preview', '/_live/monthly', '/_activity?id=monthly', '/_draft_review?id=monthly']) assert.doesNotMatch((await X.get(p, WHO)).text, out, p);
    const seen = JSON.parse((await X.get('/_cockpit', WHO)).text).reports.find((r) => r.id === 'monthly');
    assert.deepEqual([seen.error, seen.log, seen.canManage], ['The last refresh failed.', '', true]);
    assert.equal(JSON.parse((await X.get('/_activity?id=monthly', WHO)).text).lastError.error, 'The last refresh failed.');
    const tokens = {};
    for (const who of [WHO, 'admin@example.com']) tokens[who] = (await call('/_mcp_tokens', { name: 'x', scope: 'edit', days: 1 }, who)).j.token;
    for (const name of ['get_report', 'get_build_status', 'git_status']) {
      const mine = await X.tool(tokens[WHO], name, { report: 'monthly' }); assert.doesNotMatch(mine, out, name); assert.match(mine, /The last refresh failed/, name);
      assert.match(await X.tool(tokens['admin@example.com'], name, { report: 'monthly' }), /sales-north/, name);
    }
  } finally { await X.stop(); }
});
