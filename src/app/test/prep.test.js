// Cleaning steps of a Data entry item: the messy file people have every month becomes rows for the item's columns.
// What must hold: right numbers or a refusal that names the step; errors point to the cell of the ORIGINAL file; an item without
// steps reads as before; only admins try steps, only uploaders see them.
//
//   cd app && node --test test/prep.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort } = require('./lib/port.js');
const prep = require('../datasources/prep.js');
const { openFile, parseFile, LIMITS } = require('../datasources/tablefile.js');
const { xlsx } = require('../reports/exportx.js');

const csv = (text) => openFile(Buffer.from(text), 'a.csv');
const steps = (...s) => { const c = prep.check(s); assert.equal(c.error, undefined, c.error); return c.steps; };
const go = (text, ...s) => prep.run(typeof text === 'string' ? csv(text) : text, steps(...s), { sample: 5 });
const cells = (r) => { assert.equal(r.ok, true, r.failed && r.failed.message); return r.rows.map((x) => x.v); };
const H = (row, rows) => ({ do: 'header', row, rows });
const WIDE = (o) => Object.assign({ do: 'unpivot', others: true, keep: ['Store'], nameTo: 'Month', valueTo: 'Value' }, o);
const MESSY = `Harbor Lane Market: sales by store
Printed 02/12/2026

Store;Region;Jan;Feb;Total
North;A ;1.234,56;2.000,00;3.234,56
;B;10,00;;10,00
South;A;1,00;2,00;3,00
Total;;1.245,56;2.002,00;3.247,56
`;

test('the messy file of every month: suggested steps give the right rows, and the source of every cell is known', () => {
  const s = prep.suggest(csv(MESSY), []);
  assert.deepEqual(s.map((x) => x.do), ['header', 'dropRows', 'fillDown', 'trim', 'remove', 'unpivot', 'number']);
  const r = go(MESSY, ...s);
  assert.deepEqual(r.columns, ['Store', 'Region', 'Month', 'Value']);
  assert.deepEqual(cells(r), [['North', 'A', 'Jan', 1234.56], ['North', 'A', 'Feb', 2000], ['North', 'B', 'Jan', 10], ['South', 'A', 'Jan', 1], ['South', 'A', 'Feb', 2]]);
  assert.deepEqual(r.place(r.rows[1], 'Value'), { row: 5, column: 'Feb (D)', note: '' });
  assert.deepEqual(r.place(r.rows[2], 'Store'), { row: 6, column: 'Store (A)', note: ' (filled down from row 5)' });
  assert.deepEqual(r.place(r.rows[2], 'Month'), { row: 4, column: 'Jan (C)', note: '' }, 'a month comes from the header');
  const fx = Object.fromEntries(r.fx.map((f) => [f.do, f]));
  assert.deepEqual([fx.dropRows.in, fx.dropRows.out, fx.dropRows.dropped[0].n], [4, 3, 8]);
  assert.equal(fx.unpivot.empty, 1);
  assert.deepEqual(prep.suggest(csv('Store,Sales\nS1,4\nS2,5\n'), []), [], 'a clean file needs nothing');
});

test('two header rows are joined: by the merged cells of Excel, or up to the next title in a CSV file', () => {
  assert.deepEqual(go('Store;2025;;2026;\n;Jan;Feb;Jan;Feb\nS1;1;2;3;4\n', H(1, 2)).columns, ['Store', '2025 Jan', '2025 Feb', '2026 Jan', '2026 Feb']);
  assert.deepEqual(prep.suggest(csv('Store;2025;;2026;\n;Jan;Feb;Jan;Feb\nS1;1;2;3;4\n'), [])[0], { do: 'header', row: 1, rows: 2 });
  const book = { kind: 'xlsx', sheets: [{ name: 'A' }], read: () => ({ merges: [{ c1: 1, r1: 1, c2: 2, r2: 1 }], rows: [{ n: 1, v: ['Store', 'Sales', '', ''] }, { n: 2, v: ['', 'Jan', 'Feb', 'Note'] }, { n: 3, v: ['S1', 1, 2, 'x'] }] }) };
  assert.deepEqual(go(book, H(1, 2)).columns, ['Store', 'Sales Jan', 'Sales Feb', 'Note'], 'the title does not run past its merged cell');
});

/** A small .xlsx from its parts (stored, not packed): what Excel writes and exportx.js does not. */
function zipOf(files) {
  const parts = [], dir = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), d = Buffer.from(text), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(n.length, 26); c.writeUInt32LE(0x02014b50, 0); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, d); dir.push(c, n); at += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(dir), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, cd, e]);
}
test('an Excel file: dates by their format, merged cells, empty rows keep the right row numbers, any sheet', () => {
  const s = (ref, x) => `<c r="${ref}" t="inlineStr"><is><t>${x}</t></is></c>`, n = (ref, x, style) => `<c r="${ref}"${style ? ` s="${style}"` : ''}><v>${x}</v></c>`;
  const sheet = '<worksheet><sheetData>' + `<row r="1">${s('A1', 'Harbor Lane Market')}</row><row r="2" ht="30"/><row r="3">${s('A3', 'Store')}${n('B3', 46023, 1)}${n('C3', 46054, 2)}</row>`
    + `<row r="4">${s('A4', 'North')}${n('B4', 5)}${n('C4', 46023)}</row><row r="5"/><row r="6"><c r="A6"/>${n('B6', 7, 3)}</row></sheetData><mergeCells><mergeCell ref="A4:A6"/></mergeCells></worksheet>`;
  const file = (pr) => zipOf({ 'xl/workbook.xml': `<workbook>${pr}<sheets><sheet name="Cover" sheetId="1" state="hidden" r:id="r1"/><sheet name="Sales &amp; more" sheetId="2" r:id="r2"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Target="worksheets/a.xml"/><Relationship Id="r2" Target="/xl/worksheets/b.xml"/></Relationships>',
    'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="mmm\\-yy"/><numFmt numFmtId="165" formatCode="&quot;day&quot; 0.0 [Red]"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>',
    'xl/worksheets/a.xml': '<worksheet><sheetData/></worksheet>', 'xl/worksheets/b.xml': sheet });
  const book_ = openFile(file(''), 'x.xlsx');
  assert.deepEqual(book_.sheets, [{ name: 'Cover', hidden: true }, { name: 'Sales & more', hidden: false }]);
  const found = prep.suggest(book_, []);
  assert.deepEqual(found.slice(0, 2), [{ do: 'sheet', name: 'Sales & more' }, H(3, 1)]);
  const r = go(book_, ...found.slice(0, 2), { do: 'fillDown', columns: ['Store'] }, WIDE());
  assert.deepEqual(cells(r), [['North', '2026-01-01', 5], ['North', '2026-02-01', 46023], ['North', '2026-01-01', 7]], 'a plain number stays a number');
  assert.deepEqual(r.place(r.rows[2], 'Value'), { row: 6, column: '2026-01-01 (B)', note: '' });
  assert.deepEqual(openFile(file('<workbookPr date1904="1"/>'), 'x.xlsx').read(1).rows[2].v[1], '2030-01-02');
});

test('one column per day: the steps are found once, and dates that are read already are not suggested again', () => {
  const days = csv('Store,2026-11-16,2026-11-17,2026-11-18\nS1,1,2,3\nS2,4,5,6\n'), found = prep.suggest(days, []);
  assert.deepEqual(found.map((s) => s.do), ['unpivot']);
  assert.deepEqual(prep.suggest(days, found), []);
});
test('every other step', () => {
  assert.deepEqual(cells(go('A,B\n1,2\n,\n3,4\n', { do: 'dropEmpty' })), [['1', '2'], ['3', '4']]);
  const T = 'A,B\nTotal,1\nGrand total,2\nTotally,3\n,4\nx,5\n';
  const left = (when, text) => cells(go(T, { do: 'dropRows', column: 'a', when, text })).map((x) => x[1]).join('');
  assert.deepEqual([left('empty'), left('equals', 'TOTAL'), left('starts', 'total'), left('contains', 'total')], ['1235', '2345', '245', '45']);
  assert.deepEqual(cells(go('A,B\n a  b\u00a0,"c "\n', { do: 'trim', columns: ['A'] })), [['a b', 'c ']]);
  assert.deepEqual(cells(go('A,B\nn/a,n/a x\n', { do: 'replace', columns: [], find: 'n/a', with: '', whole: true })), [['', 'n/a x']]);
  assert.deepEqual(cells(go('A,B\na.a,1\n', { do: 'replace', columns: ['A'], find: '.', with: '-' })), [['a-a', '1']], 'a point is a point, not a pattern');
  const sp = go('A,B\nx - y - z,1\nq,2\n', { do: 'split', column: 'A', sep: '-', into: ['P', 'Q'] });
  assert.deepEqual([sp.columns, cells(sp), sp.fx[0].longer], [['P', 'Q', 'B'], [['x', 'y - z', '1'], ['q', '', '2']], 1]);
  const jo = go('A,B,C\nx,1,y\n,2,z\n', { do: 'join', columns: ['A', 'C'], sep: ' / ', into: 'K' });
  assert.deepEqual([jo.columns, cells(jo), jo.place(jo.rows[0], 'K').column], [['K', 'B'], [['x / y', '1'], ['z', '2']], 'A (A) + C (C)']);
  assert.deepEqual(go('A,B\n1,2\n', { do: 'rename', columns: [{ from: 'A', to: 'B' }, { from: 'B', to: 'A' }] }).columns, ['B', 'A']);
  const m = go('A,B,C\n1,2,3\n', { do: 'rename', map: true, columns: [{ from: 'A', to: 'B' }] });
  assert.deepEqual([m.columns, cells(m), m.fx[0].lost], [['B', 'C'], [['1', '3']], ['B']]);
  assert.deepEqual(cells(go('A,B\n1,2\n\n3,4\n', { do: 'remove', columns: ['B', 'gone'] })), [['1'], [''], ['3']]);
  assert.equal(go('A,B\n1,2\n', { do: 'dropEmpty', off: true }).fx.length, 0, 'a step that is off does nothing');
});

test('numbers and dates of another notation: read exactly, or refused cell by cell', () => {
  const { numberReader, readDate } = prep._test, n = numberReader(',', '.');
  assert.deepEqual(['1.234,56', '1234,5', '-1.234', '(1.000,5)', '\u22125', '0,0'].map(n), [1234.56, 1234.5, -1234, -1000.5, -5, 0]);
  assert.deepEqual(['1,234.56', '1.23,4', '12.34', 'x', '5%', '1.2345', '12345678901234567', ''].map(n), Array(8).fill(null));
  assert.equal(numberReader(',', ' ')('1\u00a0234,5'), 1234.5);
  const d = (x, o) => readDate(x, o);
  assert.deepEqual([d('31/12/2026', 'dmy'), d('12/31/2026', 'mdy'), d('5.3.26', 'dmy'), d('20261231', 'ymd'), d('Jan 2026', 'my'), d('02/2026', 'my'), d('3 March 2026', 'dmy'), d('2026-12-31', 'mdy'), d('31/12/2026 2:05 pm', 'dmy')],
    ['2026-12-31', '2026-12-31', '2026-03-05', '2026-12-31', '2026-01-01', '2026-02-01', '2026-03-03', '2026-12-31', '2026-12-31 14:05:00']);
  assert.deepEqual([d('31/12/2026', 'mdy'), d('30/02/2026', 'dmy'), d('Jan', 'my'), d('1.5', 'my'), d('x', 'dmy')], Array(5).fill(null));
  const r = go('Store,Jan,Feb\nS1,"1,5",abc\n', WIDE(), { do: 'number', columns: ['Value'], decimal: ',', group: '.' });
  assert.equal(r.ok, false); assert.equal(r.failed.step, 1); assert.equal(r.rows, undefined);
  assert.deepEqual(r.failed.errors.map((e) => [e.row, e.column]), [[2, 'Feb (C)']]);
  assert.equal(go('Store,Jan\nS1,1\nS2,2\n', WIDE(), { do: 'date', columns: ['Month'], order: 'my' }).failed.errorCount, 1, 'one header cell is one problem');
});

test('a file that does not fit stops at the step, says what was expected, and gives no rows', () => {
  const stops = (r, step, re) => { assert.equal(r.ok, false); assert.equal(r.failed.step, step, r.failed.message); assert.match(r.failed.message, re); assert.equal(r.rows, undefined); };
  const drop = { do: 'dropRows', column: 'Store', when: 'empty' };
  stops(go('a\n\nStore,B\n1,2\n', H(2), drop), 0, /Expected the header in row 2, but that row is empty/);
  stops(go('Store,B\n1,2\n', H(9), drop), 0, /the file has only 2 rows/);
  stops(go('T,x\nnew,line\nStore,B\nS1,2\n', H(2), drop), 1, /Expected a column "Store".*"new", "line".*"Store" is in row 3 of the file; the header is read from row 2/);
  const two = openFile(xlsx([{ name: 'Data', columns: ['A'], rows: [[1]] }, { name: 'Notes', columns: ['B'], rows: [[2]] }]), 'x.xlsx');
  stops(go(two, { do: 'sheet', name: 'Sales' }), 0, /Expected a sheet "Sales"\. The sheets of this file are "Data", "Notes"/);
  assert.deepEqual(go(two, { do: 'sheet', name: 'notes' }).columns, ['B']);
  stops(go('A\n1\n', { do: 'sheet', name: 'Data' }), 0, /this is a CSV file/);
  // A new month is taken in only when the step says so; a sum never counts as a month.
  assert.deepEqual(cells(go('Store,Jan,Feb,Mar\nS1,1,2,3\n', WIDE())).map((x) => x[1]), ['Jan', 'Feb', 'Mar']);
  const only = WIDE({ others: false, columns: ['Jan', 'Feb'] });
  stops(go('Store,Jan,Feb,Mar\nS1,1,2,3\n', only), 0, /Found a new column: "Mar"\. Expected "Store", "Jan", "Feb"/);
  stops(go('Store,Jan\nS1,1\n', only), 0, /Expected a column "Feb"/);
  for (const sum of ['Total', 'YTD 2026', 'Q1', 'Jan-Feb']) stops(go(`Store,Jan,Feb,${sum}\nS1,1,2,3\n`, WIDE()), 0, /Expected only columns like "Jan", "Feb", but found/);
  stops(go('Store,Jan,Jan\nS1,1,2\n', WIDE()), 0, /Two columns have the same header: "Jan"/);
  stops(go('Store,Jan,\nS1,1,2\n', WIDE()), 0, /Column C has values but no header/);
  stops(go('A\nx\n', { do: 'dropRows', column: 'A', when: 'equals', text: 'x' }), -1, /No rows are left/);
  stops(go('A,B\n1,2\n', { do: 'join', columns: ['A', 'B'], sep: '', into: 'A', keep: true }), 0, /There is already a column "A"/);
});

test('columns into rows: a total never becomes a row, whatever stands beside it', () => {
  const wide = (heads, o) => prep.run(csv(`Store,${heads}\nS1${',1'.repeat(heads.split(',').length)}\n`), steps(WIDE(o)), { learn: true });
  for (const heads of ['Tháng 1/2026,Tháng 2/2026,Tổng', '202601,202602,202603,Total', 'Tháng 1,Tháng 2,Tổng', 'T1,T2,Cộng', 'Jan,Total', 'North,South,Total', 'North,South,Tong cong', 'T1/2026,T2/2026,Lũy kế', 'Jan,Feb,Grand total', 'A,B,Sum', 'A,B,YTD', 'A,B,TONG']) {
    const r = wide(heads); assert.equal(r.ok, false, heads); assert.match(r.failed.message, /Expected only columns like .* but found "[^"]+", which looks like a total/, heads);
  }
  for (const heads of ['Jan,Feb,Jan plan,Feb plan', 'Jan,Feb,Mar,Cumulative Mar', 'Jan,Feb,Mar growth %']) assert.equal(wide(heads).ok, false, heads);
  for (const heads of ['Tháng 1/2026,Tháng 2/2026', 'T1/2026,T2/2026', '202601,202602', 'Jan', '2026 Jan,2026 Feb', 'Jan-26,Feb-26', '1 Jan 2026,2 Jan 2026', 'Q1-26,Q2-26', 'Tổng công ty A,Cộng đồng']) assert.equal(wide(heads).ok, true, heads);
  const { kindOf } = prep._test;
  assert.deepEqual(['Jan 2026', 'Tháng 1/2026', 'T1/2026', '202601', 'Jan plan', 'Cumulative Mar', 'Mar growth %', '5 Jan', 'TotalEnergies'].map(kindOf), ['month', 'series:thang', 'series:t', 'month', '', '', '', 'day', '']);
});

test('columns into rows: names without a series are remembered from the sample, and a new one stops the upload', () => {
  const file = (heads) => csv(`Store,${heads}\nS1${',1'.repeat(heads.split(',').length)}\n`), run = (heads, o, opt) => prep.run(file(heads), steps(WIDE(o)), opt);
  assert.deepEqual(run('North,South', {}, { learn: true }).fx[0].seen, ['North', 'South']);
  assert.deepEqual(run('Jan,Feb', {}, { learn: true }).fx[0].seen, [], 'months need no list: the next month is taken in');
  assert.equal(run('North,South', { seen: ['north', 'South'] }).ok, true);
  assert.match(run('North,South,Web', { seen: ['North', 'South'] }).failed.message, /Found a new column: "Web"\. Expected only "North", "South"/);
  assert.match(run('North,South,Web', { seen: ['North', 'South'] }, { learn: true }).failed.message, /Found a new column/, 'the admin decides, not the preview');
  assert.match(run('North,South', {}).failed.message, /not months or another series/, 'an upload never guesses');
  assert.equal(run('Jan', {}).ok, true, 'the file of January has one month');
});

test('fill down: a row with only numbers may be a total without a label, so it stops', () => {
  const F = { do: 'fillDown', columns: ['Store', 'Product'] }, T = 'Store,Product,Sales\nNorth,A,1\n,B,2\n,,3\n';
  const r = go(T, F);
  assert.equal(r.ok, false); assert.match(r.failed.message, /^Row 4 has only numbers \("3"\)/);
  assert.equal(go(T, { do: 'fillDown', columns: ['Store'] }).ok, false);
  assert.equal(go(T, Object.assign({ numbers: true }, F)).rows.length, 3, 'allowed on purpose');
  assert.deepEqual(prep.suggest(csv(T.replace(',,3', ',C,4\n,D,5\n,,12')), []), [{ do: 'dropRows', column: 'Product', when: 'empty' }, { do: 'fillDown', columns: ['Store'] }]);
  assert.equal(go('Store,Year,Sales\nNorth,2025,1\n,2026,2\n', { do: 'fillDown', columns: ['Store'] }).ok, true, 'a year says which row it is');
});

test('drop rows: the suggestion takes the whole text, and a total that stays is named', () => {
  const T = 'Customer,Sales\nAcme,2\nTotalEnergies,3\nTotal,5\nGrand total,5\n';
  const s = prep.suggest(csv(T), []);
  assert.deepEqual(s, [{ do: 'dropRows', column: 'Customer', when: 'equals', text: 'Total' }, { do: 'dropRows', column: 'Customer', when: 'equals', text: 'Grand total' }]);
  const r = go(T, ...s); assert.deepEqual(cells(r).map((x) => x[0]), ['Acme', 'TotalEnergies']); assert.equal(r.fx.some((f) => f.still), false);
  assert.deepEqual(go(T, s[0]).fx[0].still, [{ n: 5, v: ['Grand total', '5'] }]);
});

test('a thousands group never starts with 0: the same rule with and without steps', () => {
  const { numberReader } = prep._test, { _convert } = require('../datasources/datasets.js');
  assert.deepEqual([numberReader('.', ',')('0,125'), numberReader(',', '.')('0.125'), numberReader(',', '.')('000.123'), numberReader(',', '.')('0,125')], [null, null, null, 0.125]);
  for (const t of ['0,125', '-0,125', '012,345']) for (const type of ['NUMBER', 'INTEGER']) assert.ok(_convert({ type }, t, t).error, t);
  assert.equal(prep.commasFit('1,234.5'), true);
});

const bookOf = (rows) => zipOf({ 'xl/workbook.xml': '<workbook><sheets><sheet name="A" sheetId="1" r:id="r1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Target="worksheets/a.xml"/></Relationships>', 'xl/worksheets/a.xml': `<worksheet><sheetData>${rows}</sheetData></worksheet>` });
test('an Excel file has limits: far addresses, rows, cells and unpacked size are refused at once', () => {
  const read = (rows) => () => parseFile(bookOf(rows), 'x.xlsx');
  assert.throws(read('<row r="1"><c r="ZZZZZZ1"><v>1</v></c></row>'), /more than 16,384 columns/);
  assert.throws(read('<row r="1"><c r="XFE1"><v>1</v></c></row>'), /more than 16,384 columns/); assert.equal(read('<row r="1"><c r="XFD1"><v>1</v></c></row>')()[0].v.length, 16384);
  assert.throws(read('<row r="1048577"><c><v>1</v></c></row>'), /more than 1,048,576 rows/);
  assert.throws(read('<row/>'.repeat(1048577)), /more than 1,048,576 rows/);
  assert.throws(read('<row><c r="XFD1"/></row>'.repeat(700)), /more than 10,000,000 cells/);
  assert.throws(read('<row r="1"><c r="A1"><v>1</v></c></row><row r="2"><c r="A2"><v>2</v>'), /damaged/, 'never the first half of a sheet');
  const was = LIMITS.part; LIMITS.part = 100;
  try { assert.throws(read('<row><c><v>1</v></c></row>'.repeat(20)), /larger than/); } finally { LIMITS.part = was; }
});
test('an empty row that only has a height keeps the row numbers below it right, also without steps', () => {
  const rows = '<row r="1"><c r="A1"><v>1</v></c></row><row r="2" ht="30"/><row r="3"><c r="A3"><v>3</v></c></row>';
  assert.deepEqual(parseFile(bookOf(rows), 'x.xlsx'), [{ n: 1, v: [1] }, { n: 2, v: [] }, { n: 3, v: [3] }]);
});

test('only known steps in a sensible order are saved, and a run has limits', () => {
  const no = (s, re) => assert.match(prep.check(s).error || '', re);
  no('x', /not a list/); no([{ do: 'eval', code: '1' }], /Step 1 .*not known/); no([{ do: 'constructor' }], /not known/); no([null], /not known/);
  no([{ do: 'trim' }, H(1)], /Step 2 \(Header row\): This must come before/); no([{ do: 'trim' }, { do: 'sheet', name: 'A' }], /first step/);
  no([{ do: 'rename', map: true, columns: [] }, { do: 'trim' }], /last step/); no([H(0)], /1 to 1000/); no([{ do: 'dropRows', column: 'A', when: 'like' }], /Choose when/);
  no([{ do: 'number', columns: ['A'], decimal: '.', group: '.' }], /must be different/); no(Array(31).fill({ do: 'trim' }), /At most 30/);
  assert.deepEqual(prep.check([{ do: 'trim', columns: ['A', 'a'], extra: 1 }]).steps, [{ do: 'trim', columns: ['A'] }], 'nothing unknown is kept');
  const grow = Array(6).fill({ do: 'replace', columns: [], find: 'a', with: 'a'.repeat(50) });
  assert.match(go('A\na\n', ...grow).failed.message, /longer than 32,767/);
  const wide = 'S,' + Array.from({ length: 200 }, (_, i) => 'c' + i).join(',') + '\n' + ('x' + ',1'.repeat(200) + '\n').repeat(1100);
  assert.match(go(wide, WIDE({ keep: ['S'] })).failed.message, /more than 200,000 rows/);
  assert.match(prep.run(csv('A\n' + 'x\n'.repeat(5000)), steps({ do: 'trim' }), { ms: -1 }).failed.message, /took longer/);
});

// ── through the server ──
const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-prep-' + process.pid;
const ADMIN = 'admin@example.com', UP = 'uploader@example.com', FILL = 'filler@example.com';
let PORT = 0, child = null, work = '', logs = '';
async function call(pathname, { as = ADMIN, method = 'GET', body } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, text, json };
}
/** Windows sometimes locks a file that was just renamed; the page would ask again, and so does the test. Only for that message. */
const post = async (p, body, as) => {
  for (let i = 0; ; i++) {
    const r = await call(p, { method: 'POST', body, as });
    if (process.platform !== 'win32' || i >= 20 || r.status !== 500 || !/EPERM[^"]*rename/.test(r.text)) return r;
    await new Promise((ok) => setTimeout(ok, 50));
  }
};
const b64 = (t) => Buffer.from(t).toString('base64');
const upload = (code, text, as = UP) => post('/_datasets/check', { code, fileName: 'm.csv', b64: b64(text) }, as);
const save = (o) => post('/_datasets/save', Object.assign({ name: o.code, mode: 'append', uploaders: [{ kieu: 'email', id: UP }],
  columns: [{ name: 'Store', type: 'STRING', required: true }, { name: 'Month', type: 'STRING' }, { name: 'Value', type: 'NUMBER', max: 5000 }] }, o));
const saved = async (o) => { const r = await save(o); assert.equal(r.status, 200, r.text); };
const rowsIn = async (code) => (await call(`/_datasets/rows?code=${code}`)).json;
const book = () => JSON.parse(fs.readFileSync(path.join(work, '_data', 'datasets.json'), 'utf8'));
const STEPS = [H(4), { do: 'dropRows', column: 'Store', when: 'starts', text: 'Total' }, { do: 'fillDown', columns: ['Store'] }, { do: 'remove', columns: ['Total', 'Region'] }, WIDE(), { do: 'number', columns: ['Value'], decimal: ',', group: '.' }];

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-prep-')); PORT = await freePort();
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 600; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch (e) { /* not up yet */ }
    if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await new Promise((r) => setTimeout(r, 100));
  }
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* busy */ } });

test('an item without steps answers and is saved as before', async () => {
  await saved({ isNew: true, code: 'plain' });
  assert.equal('prep' in book().items.find((x) => x.code === 'plain'), false);
  const c = await upload('plain', 'Store,Month,Value\nS1,Jan,4\n');
  assert.deepEqual(Object.keys(c.json), ['ok', 'token', 'rowCount', 'mode', 'warnings', 'existing', 'preview']);
  assert.equal((await post('/_datasets/commit', { token: c.json.token }, UP)).status, 200);
  const bad = await upload('plain', 'Store,Month,Value\nS1,Jan,x\n');
  assert.deepEqual(bad.json, { ok: false, errors: [{ row: 2, column: 'Value', message: 'Must be a number (decimal point is ".") (value: "x")' }], errorCount: 1, warnings: [] });
  assert.equal((await call('/_datasets/history?code=plain')).json.items.some((x) => 'prep' in x), false);
  assert.deepEqual(parseFile(Buffer.from('A;B\n1;2\n'), 'x.csv'), [{ n: 1, v: ['A', 'B'] }, { n: 2, v: ['1', '2'] }]);
});

test('steps run on every upload, are shown before Submit, and history keeps their version', async () => {
  assert.match((await save({ isNew: true, code: 'sales', prep: { steps: [{ do: 'nope' }] } })).json.error, /Step 1/);
  await saved({ isNew: true, code: 'sales', prep: { steps: STEPS } });
  const c = await upload('sales', MESSY);
  assert.equal(c.json.ok, true, c.text); assert.equal(c.json.prep.v, 1); assert.equal(c.json.prep.fx.length, 6); assert.equal(c.json.rowCount, 5);
  assert.equal((await rowsIn('sales')).total, 0, 'nothing is stored before Submit');
  assert.equal((await post('/_datasets/commit', { token: c.json.token }, UP)).status, 200);
  const before = await rowsIn('sales');
  assert.equal(before.rows.reduce((a, r) => a + r.Value, 0), 3247.56);
  // Settings saved without touching the steps keep them; other steps make a new version and leave stored rows alone.
  await saved({ code: 'sales' }); assert.equal(book().items.find((x) => x.code === 'sales').prep.v, 1);
  await saved({ code: 'sales', prep: { steps: STEPS } }); assert.equal(book().items.find((x) => x.code === 'sales').prep.v, 1, 'the same steps are the same version');
  await saved({ code: 'sales', prep: { steps: STEPS.concat({ do: 'trim', columns: [] }) } });
  assert.deepEqual((await rowsIn('sales')).rows, before.rows);
  await upload('sales', MESSY);
  const rejected = await upload('sales', MESSY.replace('Store;', 'Shop;'));
  assert.equal(rejected.json.ok, false);
  const h = (await call('/_datasets/history?code=sales', { as: UP })).json.items;
  assert.deepEqual(h.map((x) => [x.status, x.prep]).sort(), [['REJECTED', 2], ['SUCCESS', 1]]);
  const v = (await call('/_datasets/prep?code=sales', { as: UP })).json;
  assert.deepEqual([v.v, v.versions.map((x) => [x.v, x.steps.length])], [2, [[2, 7], [1, 6]]]);
});

test('errors after the steps point to the original file, and a refused file stores nothing', async () => {
  const total = (await rowsIn('sales')).total;
  const high = await upload('sales', MESSY.replace('2.000,00', '9.000,00'));
  assert.deepEqual(high.json.errors, [{ row: 5, column: 'Feb (D)', message: '9000 is above the maximum 5000.', to: 'Value' }]);
  const text = await upload('sales', MESSY.replace('10,00;;', 'abc;;'));
  assert.deepEqual([text.json.prep.failed.step, text.json.errors[0].row, text.json.errors[0].column], [5, 6, 'Jan (C)']);
  const head = await upload('sales', MESSY.replace('Store;', 'Shop;'));
  assert.deepEqual([head.json.token, head.json.prep.failed.step, head.json.prep.failed.title], [undefined, 1, 'Drop rows']);
  assert.match(head.json.prep.failed.message, /Expected a column "Store"/);
  // Without «Read numbers» a decimal comma would become a number a hundred times too large.
  await saved({ isNew: true, code: 'commas', prep: { steps: STEPS.slice(0, 5) } });
  const comma = await upload('commas', MESSY);
  assert.equal(comma.json.ok, false); assert.match(comma.json.errors[0].message, /decimal comma/); assert.equal(comma.json.errors[0].column, 'Jan (C)');
  await saved({ isNew: true, code: 'other', columns: [{ name: 'City', type: 'STRING' }], prep: { steps: STEPS } });
  assert.match((await upload('other', MESSY)).json.prep.failed.message, /there is no column "City"/);
  assert.equal((await rowsIn('sales')).total, total);
});

test('a header that is there twice is refused when the item uses one of the two', async () => {
  const T = 'Store,Month,Value,Value\nS1,Jan,4,5\n', trim = { do: 'trim', columns: [] };
  await saved({ isNew: true, code: 'twins', prep: { steps: [trim] } });
  const c = await upload('twins', T);
  assert.equal(c.json.ok, false); assert.match(c.json.prep.failed.message, /The header "Value" is there twice, in the columns C and D/);
  assert.equal((await upload('twins', T.replace('Value,Value', 'Value,Note,Note').replace('4,5', '4,x,y'))).json.ok, true, 'columns the item does not use');
  await saved({ code: 'twins', prep: { steps: [trim, { do: 'remove', columns: ['Value (2)'] }] } });
  assert.deepEqual((await upload('twins', T)).json.preview.rows, [['S1', 'Jan', 4]]);
  await saved({ code: 'twins', prep: { steps: [{ do: 'rename', map: true, columns: [{ from: 'Sales', to: 'Value' }] }] } });
  assert.match((await upload('twins', T.replace('Value,Value', 'Sales,Sales'))).json.prep.failed.message, /"Sales" is there twice/);
  const s = await post('/_datasets/prep/sample', { fileName: 'm.csv', b64: b64(T) });
  assert.match((await post('/_datasets/prep/preview', { token: s.json.token, steps: [], columns: ['Store', 'Value'] })).json.twins[0], /"Value" is there twice/);
});

test('settings changed between check and Submit: nothing is stored', async () => {
  const columns = [{ name: 'Month', type: 'STRING' }, { name: 'Store', type: 'STRING' }, { name: 'Value', type: 'NUMBER' }];
  for (const [i, prepOf] of [undefined, { steps: [{ do: 'trim', columns: [] }] }].entries()) {
    const code = 'turn' + i; await saved({ isNew: true, code, prep: prepOf });
    const c = await upload(code, 'Store,Month,Value\nS1,Jan,4\n'); assert.equal(c.json.ok, true, c.text);
    await saved({ code, columns });
    const r = await post('/_datasets/commit', { token: c.json.token }, UP);
    assert.equal(r.status, 409, r.text); assert.match(r.json.error, /changed after the file was checked\. Nothing was saved/); assert.equal((await rowsIn(code)).total, 0);
    const again = await upload(code, 'Store,Month,Value\nS1,Jan,4\n'); await saved({ code, name: 'Another name', columns });
    assert.equal((await post('/_datasets/commit', { token: again.json.token }, UP)).status, 200, 'a new title changes nothing in the rows');
    assert.deepEqual([(await rowsIn(code)).rows[0].Store, (await rowsIn(code)).rows[0].Month], ['S1', 'Jan']);
  }
});

test('«1.234» as text can be two numbers: said before Submit', async () => {
  const warned = async (code, ...v) => (await upload(code, 'Store,Month,Value\n' + v.map((x) => `S1,Jan,${x}\n`).join(''))).json.warnings;
  for (const code of ['plain', 'turn1']) {
    const w = await warned(code, '1.234', '2.500'); assert.equal(w.length, 1, code); assert.match(w[0], /Column "Value".*"1\.234" is not 1234/);
    assert.equal((await warned(code, '500', '1.234')).length, 1);
    for (const v of [['1.234', '2.5'], ['0.125'], ['1234.567'], ['12', '7'], ['1.234', '1500']]) assert.deepEqual(await warned(code, ...v), [], v.join());
  }
});

test('steps switched off or removed: the file is read as it always was', async () => {
  await saved({ code: 'commas', prep: { steps: STEPS.slice(0, 5).map((s) => Object.assign({ off: true }, s)) } });
  const c = await upload('commas', 'Store,Month,Value\nS1,Jan,4\n');
  assert.equal(c.json.ok, true, c.text); assert.equal('prep' in c.json, false);
  await saved({ code: 'commas', prep: { steps: [] } });
  assert.equal(book().items.find((x) => x.code === 'commas').prep.v, 3);
});

test('only admins try steps, on their own sample; people who only fill in a form learn nothing about them', async () => {
  const s = await post('/_datasets/prep/sample', { fileName: 'm.csv', b64: b64(MESSY) });
  assert.equal(s.status, 200, s.text);
  const p = await post('/_datasets/prep/preview', { token: s.json.token, steps: [], look: -1 });
  assert.equal(p.json.suggest.length, 7); assert.equal(p.json.before.rows[0].v[0], 'Harbor Lane Market: sales by store');
  const full = await post('/_datasets/prep/preview', { token: s.json.token, steps: STEPS });
  assert.deepEqual(full.json.guess.map((g) => [g.name, g.type]), [['Store', 'STRING'], ['Month', 'STRING'], ['Value', 'NUMBER']]);
  assert.deepEqual([full.json.total, full.json.suggest], [5, []]);
  for (const path_ of ['sample', 'preview']) assert.equal((await post('/_datasets/prep/' + path_, { token: s.json.token, steps: [], fileName: 'a.csv', b64: b64('A\n1\n') }, UP)).status, 403, path_);
  assert.equal((await post('/_datasets/prep/sample', { code: 'sales', last: true })).json.fileName, 'm.csv');
  assert.equal((await post('/_datasets/prep/preview', { token: s.json.token, steps: [] })).status, 410, 'one sample per person');
  assert.equal((await post('/_datasets/prep/sample', { code: 'commas', last: true })).status, 404);
  assert.equal((await call('/_datasets/prep/sample')).status, 405);
  assert.equal((await call('/_datasets/prep?code=sales', { as: FILL })).status, 404);
  assert.equal((await post('/_datasets/form/save', { code: 'sales', title: 'Sales', enabled: true, audience: 'all', destination: 'portal', sections: [], questions: (await call('/_datasets')).json.items.find((x) => x.code === 'sales').form.questions })).status, 200);
  const seen = (await call('/_datasets', { as: FILL })).json.items.find((x) => x.code === 'sales');
  assert.equal(seen.canFill, true); assert.equal('prep' in seen, false);
  assert.equal(book().items.find((x) => x.code === 'sales').prep.v, 2, 'saving the form keeps the steps');
});

test('without steps too, a comma that cannot separate thousands is refused and never stored as another number', () => {
  const { _convert } = require('../datasources/datasets.js'), one = (type, t) => _convert({ type }, t, t);
  for (const [t, v] of [['1,234', 1234], ['1,234.56', 1234.56], ['-12,345,678', -12345678], ['12,34,567.5', 1234567.5], ['1234.56', 1234.56], ['1 234', 1234]]) assert.deepEqual(one('NUMBER', t), { value: v }, t);
  for (const t of ['1234,56', '0,5', '1,5', '1.234,56', '12,3456', ',5']) assert.ok(one('NUMBER', t).error, t);
  assert.equal(one('INTEGER', '1,234').value, 1234); assert.match(one('INTEGER', '1,5').error, /thousands separator/);
});

test('a quotation mark inside a cell is text: no row is swallowed, and a cell that never closes is refused', () => {
  const rows = (t) => parseFile(Buffer.from(t), 'x.csv').map((r) => r.v.join('|'));
  assert.deepEqual(rows('Item,Qty\nPipe 5" long,1\nB,2\nPipe 6" long,3\n'), ['Item|Qty', 'Pipe 5" long|1', 'B|2', 'Pipe 6" long|3']);
  assert.deepEqual(rows('Item,Qty\n"a ""b"", c",1\n'), ['Item|Qty', 'a "b", c|1']);
  assert.throws(() => rows('Item,Qty\n"open,1\nB,2\n'), /row 2: .*never closed/);
});
