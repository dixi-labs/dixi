// project.client.ts — the project of an old Power BI report (.pbip) on the screen «Move from another tool» (reports/compare.client.ts):
// pick its folder, and see what of it moves to Dixi. window.DIXI_OLD:
//   pack(files)          a folder or a .zip a person chose → { files: packed text, name } (what the server wants: move/project.ts)
//   draw(f, o)           the answer as HTML · o: { edit: pages can be chosen, open: { section: true } }
//   badge(verdict)       the answer in two words
//
// A project can hold a full copy of the data. Only the texts that describe the report leave the computer: pages, charts, formulas.
(function () {
  'use strict';
  // Keep in step with WANTED and UNWANTED of pbip.ts: the server drops everything else, and here it is not even read.
  var WANTED = /(^|\/)(definition\.pbir|model\.bim|report\.json|reportExtensions\.json|pages\.json|page\.json|visual\.json|[^/]+\.bookmark\.json|[^/]+\.tmdl)$/i;
  var UNWANTED = /(^|\/)(\.pbi|StaticResources|CustomVisuals|DAXQueries|TMDLScripts|cultures|perspectives|\.git)\//i;
  var MAX = 24 * 1048576, MAX_FILES = 6000, TOO_LARGE = 'This project is too large to check.';
  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function count(n: number, w: string) { return n.toLocaleString('en-US') + ' ' + w + (n === 1 ? '' : 's'); }
  var wanted = function (p: string) { return WANTED.test(p) && !UNWANTED.test('/' + p); };

  // ── reading what was chosen ────────────────────────────────────────────────────────────────────
  /** The texts we want out of a .zip, without unpacking the rest. */
  async function unzip(file: Blob) {
    var tail = new DataView(await file.slice(Math.max(0, file.size - 66000)).arrayBuffer()), at = -1;
    for (var i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { at = i; break; }
    if (at < 0) throw new Error('This file is not a .zip file.');
    var size = tail.getUint32(at + 12, true), from = tail.getUint32(at + 16, true), list = new DataView(await file.slice(from, from + size).arrayBuffer()), out: Dict = {}, total = 0, n = 0;
    for (var p = 0; p + 46 <= list.byteLength && list.getUint32(p, true) === 0x02014b50;) {
      var how = list.getUint16(p + 10, true), packed = list.getUint32(p + 20, true), open = list.getUint32(p + 24, true), a = list.getUint16(p + 28, true), b = list.getUint16(p + 30, true), c = list.getUint16(p + 32, true), local = list.getUint32(p + 42, true);
      var name = new TextDecoder().decode(new Uint8Array(list.buffer, p + 46, a)).replace(/\\/g, '/'); p += 46 + a + b + c;
      if (!wanted(name)) continue;
      total += open; if (total > MAX || ++n > MAX_FILES) throw new Error(TOO_LARGE);
      var h = new DataView(await file.slice(local, local + 30).arrayBuffer()), start = local + 30 + h.getUint16(26, true) + h.getUint16(28, true), body = file.slice(start, start + packed);
      if (how !== 0 && how !== 8) throw new Error('This .zip file is packed in a way Dixi does not read. Select the folder instead.');
      out[name] = await new Response(how === 8 ? body.stream().pipeThrough(new DecompressionStream('deflate-raw')) : body.stream()).text();
      if (out[name].length > open) throw new Error('This .zip file is damaged.');
    }
    return out;
  }
  /** files: what an <input> gave (a folder, or one .zip). */
  async function pack(files: File[]) {
    var texts: Dict = {}, total = 0, n = 0;
    if (files.length === 1 && /\.pbix$/i.test(files[0].name)) throw new Error('A .pbix file cannot be read. In Power BI Desktop: File → Save as → Power BI project (.pbip), then select the folder it was saved in.');
    if (files.length === 1 && /\.zip$/i.test(files[0].name)) texts = await unzip(files[0]);
    else for (var f of files) {
      var p = String((f as any).path_ || f.webkitRelativePath || f.name); if (!wanted(p)) continue;
      total += f.size; if (total > MAX || ++n > MAX_FILES) throw new Error(TOO_LARGE);
      texts[p] = await f.text();
    }
    if (!Object.keys(texts).length) throw new Error('No report was found. In Power BI Desktop: File → Save as → Power BI project (.pbip), then select the folder it was saved in.');
    var gz = await new Response(new Blob([JSON.stringify(texts)]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
    return new Promise<string>(function (ok, no) { var r = new FileReader(); r.onload = function () { var s = String(r.result).split(',')[1] || ''; if (s.length > 7000000) no(new Error(TOO_LARGE)); else ok(s); }; r.onerror = function () { no(new Error('The file could not be read.')); }; r.readAsDataURL(gz); });
  }
  /** A folder dropped on the page → its files, each with the path it had. Folders with the data or pictures are not opened. */
  async function dropped(items: any) {
    var out: File[] = [], entries = [].slice.call(items).map(function (i: any) { return i.webkitGetAsEntry && i.webkitGetAsEntry(); }).filter(Boolean);
    async function walk(e: any): Promise<void> {
      if (e.isFile) { var f: any = await new Promise(function (ok, no) { e.file(ok, no); }); f.path_ = e.fullPath.slice(1); out.push(f); return; }
      if (UNWANTED.test(e.fullPath + '/') || out.length > 4 * MAX_FILES) return;
      var r = e.createReader();
      for (;;) { var some: any[] = await new Promise(function (ok, no) { r.readEntries(ok, no); }); if (!some.length) break; for (var x of some) await walk(x); }
    }
    for (var e of entries) await walk(e);
    return out;
  }

  // ── the answer ─────────────────────────────────────────────────────────────────────────────────
  var LEVEL: Dict = { ok: ['Moves over', 'b-ok'], check: ['Moves over, check it', 'b-info'], review: ['Write again, then review', 'b-warn'], other: ['Done differently in Dixi', 'b-warn'], stay: ['Better left in Power BI', 'b-err'] };
  var LEVELS = ['ok', 'check', 'review', 'other', 'stay'];
  var VERDICT: Dict = { good: ['Good fit', 'b-ok', 'Everything on these pages has a plain counterpart in Dixi.'], changes: ['Fits with changes', 'b-warn', 'The report can move. What is listed first needs work or a decision.'],
    keep: ['Keep it in Power BI', 'b-err', 'At least half of its charts do something Dixi does not do.'], partly: ['Checked in part', 'b-warn', 'The model is in the Power BI service, so the project holds no formulas and no tables. Open the model itself in Power BI Desktop and save that as a project to check them.'],
    empty: ['No chart found', 'b-warn', 'No chart was found on the selected pages.'] };
  function badge(v: string) { var x = VERDICT[v] || VERDICT.changes; return '<span class="badge ' + x[1] + '">' + x[0] + '</span>'; }
  function css() {
    if (document.getElementById('oldCss')) return; var s = document.createElement('style'); s.id = 'oldCss';
    s.textContent = '.old .b-info{background:var(--brand-soft);color:var(--brand)}.old .pg{display:flex;flex-wrap:wrap;gap:4px 18px;margin:6px 0 14px}.old .pg label{display:inline-flex;gap:6px;align-items:center}.old td.n,.old th.n{text-align:right!important;font-variant-numeric:tabular-nums}.old td.n.z{color:var(--muted)}'
      + '.old details{border-top:1px solid var(--line);padding:8px 0}.old details>summary{cursor:pointer;font-weight:600}.old .ln{display:flex;gap:10px;padding:8px 0;border-bottom:1px solid var(--line);flex-wrap:wrap}.old .ln:last-child{border-bottom:0}.old .ln .w{flex:1;min-width:220px;overflow-wrap:anywhere}.old .ln details{border:0;padding:4px 0 0}.old .ln details>summary{font-weight:400;font-size:12px;color:var(--muted)}'
      + '.old pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0 0;padding:8px 10px;background:var(--surface-2);border-radius:6px;font:12px/1.5 ui-monospace,monospace;max-height:280px;overflow:auto}';
    document.head.appendChild(s);
  }
  var own = function (s: any) { return '<span translate="no">' + esc(s) + '</span>'; };
  function row(level: string, head: string, sub: string[], code?: string, what?: string) {
    return '<div class="ln"><div class="w"><div><b>' + head + '</b></div>' + sub.filter(Boolean).map(function (x) { return '<div class="note">' + x + '</div>'; }).join('') + (code ? '<details><summary>' + (what || 'Formula') + '</summary><pre translate="no">' + esc(code) + '</pre></details>' : '') + '</div><div><span class="badge ' + LEVEL[level][1] + '">' + LEVEL[level][0] + '</span></div></div>';
  }
  function draw(f: any, o: any) {
    css(); var v = VERDICT[f.verdict] || VERDICT.changes, whys = function (x: any) { return x.why.map(function (w: string) { return '<span>' + esc(w) + '</span>'; }).join(' · '); };
    var S: [string, string, any[], any][] = [
      ['charts', 'Charts and filters', f.charts, function (c: any) { return row(c.level, c.title ? own(c.title) : '<span>' + esc(c.type) + '</span>', [(c.title ? '<span>' + esc(c.type) + '</span> · ' : '') + own(c.page), c.dixi ? '<span>In Dixi:</span> <span>' + esc(c.dixi) + '</span>' : '', whys(c), own(c.fields.slice(0, 12).join(' · '))]); }],
      ['formulas', 'Formulas', f.formulas, function (p: any) { return row(p.level, own(p.name), [(p.kind === 'column' ? '<span>Calculated column</span> · ' : '') + own(p.table), whys(p)], p.text); }],
      ['tables', 'Tables', f.tables, function (p: any) { return row(p.level, own(p.name), [own(p.source), whys(p)], p.text, /^Calc/.test(p.source) ? '' : 'Query'); }],
      ['rules', 'Row-level security', f.rules, function (p: any) { return row(p.level, own(p.name), [own(p.source), whys(p), '<span>The people in this role are not in the project: add them in Access.</span>']); }],
      ['ways', 'Ways to use the report', f.ways, function (p: any) { return row(p.level, '<span>' + esc(p.name) + '</span>', [whys(p)]); }]];
    var h = '<div class="old"><p style="margin:0 0 4px">' + badge(f.verdict) + ' <b>' + own(f.name) + '</b></p><p class="note" style="margin-top:0">' + v[2] + '</p>';
    h += '<div><b>Pages to move</b></div><div class="pg">' + f.pages.map(function (p: any) { return '<label><input type="checkbox" data-pg="' + esc(p.id) + '"' + (p.on ? ' checked' : '') + (o.edit ? '' : ' disabled') + '> <span>' + own(p.name) + ' <span class="note">' + count(p.charts, 'chart') + (p.hidden ? ' · hidden' : '') + (p.kind === 'drillthrough' ? ' · drillthrough' : p.kind === 'tooltip' ? ' · tooltip' : '') + '</span></span></label>'; }).join('') + '</div>';
    if (f.filters.length) h += '<p class="note"><span>Filters on every page:</span> ' + own(f.filters.join(' · ')) + '</p>';
    h += '<div class="scroll"><table class="t"><thead><tr><th></th>' + LEVELS.map(function (l) { return '<th class="n">' + LEVEL[l][0] + '</th>'; }).join('') + '</tr></thead><tbody>'
      + S.filter(function (s) { return s[2].length; }).map(function (s) { return '<tr><td>' + s[1] + '</td>' + LEVELS.map(function (l) { var n = s[2].filter(function (x) { return x.level === l; }).length; return '<td class="n' + (n ? '' : ' z') + '">' + (n || '–') + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div><div style="margin-top:10px">';
    h += S.filter(function (s) { return s[2].length; }).map(function (s) { return '<details data-sec="' + s[0] + '"' + (o.open && o.open[s[0]] ? ' open' : '') + '><summary>' + s[1] + ' (' + s[2].length.toLocaleString('en-US') + ')</summary>' + s[2].slice(0, 400).map(s[3]).join('') + (s[2].length > 400 ? '<p class="note">Only the first 400 are shown.</p>' : '') + '</details>'; }).join('');
    if (f.unused.length) h += '<details data-sec="unused"' + (o.open && o.open.unused ? ' open' : '') + '><summary>Not used on these pages (' + f.unused.length.toLocaleString('en-US') + ')</summary><p class="note">Not counted above and not in the request for an AI. Another report may use them.</p><p class="note" translate="no">' + f.unused.slice(0, 400).map(function (u: any) { return esc(u.table ? u.table + '[' + u.name + ']' : u.name); }).join(' · ') + '</p></details>';
    return h + '</div></div>';
  }
  (window as any).DIXI_OLD = { pack: pack, dropped: dropped, draw: draw, badge: badge };
})();
