// csv.ts: the one reader of CSV text, for uploaded files (tablefile.js) and for connections (dixi-connect.mjs).
//
// A quotation mark opens a cell only where the cell starts: «Pipe 5" long» is text, and must not swallow the rows after it.
// A cell that is never closed is refused. Everything up to the end of the file would stand in it, and nobody would notice.

/** Rows of cells, all text. `row(n)` is called after each row, so a caller can stop at its own limit. */
function readCsv(text: string, sep: string, row?: (n: number) => void): string[][] {
  const out: string[][] = []; let cells: string[] = [], cell = '', q = false, was = false, from = 0;      // was = this cell had its quotes
  const end = () => { cells.push(cell); out.push(cells); cells = []; cell = ''; was = false; if (row) row(out.length); };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
    } else if (ch === '"' && !was && !cell.trim()) { q = was = true; from = out.length + 1; }
    else if (ch === sep) { cells.push(cell); cell = ''; was = false; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; end(); }
    else cell += ch;
  }
  if (q) throw new Error(`CSV row ${from}: a cell starts with a quotation mark (") that is never closed, so the rows after it cannot be read. Correct the file, or save it again as CSV.`);
  if (cell !== '' || cells.length) end();
  return out;
}
export { readCsv };
