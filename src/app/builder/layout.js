/* Dixi dashboard layout — two pure functions shared by the builder, the downloaded .html, the reference report of the
 * skill dixi-build-dashboard, and the tests. Works in the browser (window.DixiLayout) and in Node.
 *
 * check(template)       → [] when a layout meets the quality bar, else plain-English problems (rules below).
 * fit(blocks, width)    → how the same 12-column layout reflows at a given page width (laptop / tablet / phone).
 *
 * check() is the bar every template in app/builder/templates/ must pass (test/templates.test.js), and what an AI
 * is told to follow when it lays out a dashboard (skill dixi-build-dashboard, references/layout-standard.md).
 *
 * The rules (rows are filled left to right on the 12-column grid, the way CSS grid places blocks):
 *   1. The first block is a page header, full width.
 *   2. Filters, if any, sit in ONE row right under the header, with nothing else in that row.
 *   3. When there are KPI cards, they come next: one row, 3–6 cards (a gauge may join them), 8 cards at most in all.
 *   4. Every row fills exactly 12 columns — no holes, no ragged edge.
 *   5. Every block in a row has the same height — rows stay level.
 *   6. One block answers one question: no "A | B · C · D" titles that pack several metrics into one chart.
 *   7. No placeholder notes ("Suggested visual: …") — if the library has no fitting chart, the template waits.
 *   8. Content: a label, a group, an audience, a description, when to use it, and at least 3 business questions.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DixiLayout = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var GROUPS = ['Executive', 'Sales', 'Finance', 'Marketing', 'Operations', 'People'];
  var KPI_ROW = { kpi: 1, gauge: 1 };

  /** Blocks → rows, placed the way the grid places them (a block that does not fit starts a new row). */
  function rows(blocks) {
    var out = [], cur = [], used = 0;
    blocks.forEach(function (b) {
      var w = +b.w || 0;
      if (used + w > 12 && cur.length) { out.push(cur); cur = []; used = 0; }
      cur.push(b); used += w;
    });
    if (cur.length) out.push(cur);
    return out;
  }

  function check(t) {
    var p = [], b = (t && t.blocks) || [];
    if (!b.length) return ['No blocks.'];
    var name = function (x) { return '«' + (x.title || x.chart) + '»'; };

    // 8. content
    if (!t.label) p.push('Missing label.');
    if (GROUPS.indexOf(t.group) < 0) p.push('Group must be one of: ' + GROUPS.join(', ') + '.');
    if (!t.audience) p.push('Missing audience.');
    if (!t.description) p.push('Missing description.');
    if (!t.useWhen) p.push('Missing useWhen.');
    if (!Array.isArray(t.questions) || t.questions.length < 3) p.push('Needs at least 3 business questions.');

    var R = rows(b), i = 0;
    // 1. header
    if (b[0].chart !== 'header' || +b[0].w !== 12) p.push('The first block must be a full-width page header.');
    else i = 1;
    // 2. filters
    var fRows = R.filter(function (r) { return r.some(function (x) { return x.chart === 'filter'; }); });
    if (fRows.length > 1) p.push('Filters are spread over ' + fRows.length + ' rows. Place them in one row.');
    if (fRows.length) {
      if (R[i] !== fRows[0]) p.push('The filter row must come right after the header.');
      else i += 1;
      if (fRows[0].some(function (x) { return x.chart !== 'filter'; })) p.push('The filter row holds only filters.');
    }
    // 3. KPI cards
    var kpis = b.filter(function (x) { return x.chart === 'kpi'; });
    if (kpis.length > 8) p.push(kpis.length + ' KPI cards. The maximum is 8. Move the others to a table.');
    var kRows = R.filter(function (r) { return r.some(function (x) { return x.chart === 'kpi'; }); });
    kRows.forEach(function (r) {
      var k = r.filter(function (x) { return x.chart === 'kpi'; }).length;
      if (r.some(function (x) { return !KPI_ROW[x.chart]; })) p.push('A KPI row mixes in other charts (' + r.filter(function (x) { return !KPI_ROW[x.chart]; }).map(name).join(', ') + ').');
      if (k > 6) p.push('A KPI row has ' + k + ' cards. The maximum is 6.');
      if (r.length < 3) p.push('A KPI row has ' + r.length + ' card(s). The recommended number is 3 to 6.');
    });
    if (kRows.length && R[i] !== kRows[0]) p.push('KPI cards must come right after the header and filters.');
    // 4–5. rows
    R.forEach(function (r, n) {
      var sum = r.reduce(function (s, x) { return s + (+x.w || 0); }, 0);
      if (sum !== 12) p.push('Row ' + (n + 1) + ' fills ' + sum + ' of 12 columns (' + r.map(name).join(', ') + ').');
      var hs = r.map(function (x) { return +x.h; });
      if (hs.some(function (h) { return h !== hs[0]; })) p.push('Row ' + (n + 1) + ' has uneven heights ' + hs.join('/') + ' px.');
    });
    // 6–7. one question per block, no placeholders
    b.forEach(function (x) {
      if (/\|/.test(x.title || '')) p.push(name(x) + ' has several metrics in one title. Use one block per metric.');
      var note = (x.meta && x.meta.note) || '';
      if (/^suggested visual/i.test(note)) p.push(name(x) + ' has a placeholder note: "' + note + '".');
    });
    return p;
  }

  /* ── fit: one layout, three screens ─────────────────────────────────────
   * Breakpoints go by the width the dashboard really has (its container), not by the device:
   *   ≥ 1100 px  laptop / desktop   12 columns — the layout exactly as drawn
   *   640–1099   tablet             6 columns  — a chart keeps at least half the width (≈ 320 px), KPI cards 2–3 a line
   *   < 640      phone              2 columns  — charts take the full width, KPI cards and filters 2 a line
   * Inside each row of the drawn layout:
   *   - a block drawn at half the width or more (w ≥ 6) takes the full width;
   *   - blocks of equal width (KPI cards, filters, three charts of 4) are spread evenly over as few lines as fit,
   *     so 4 KPI cards on a tablet become 2 + 2, never 3 + 1;
   *   - otherwise blocks keep their order, wrap when a line is full, and the last block of a line stretches to fill it.
   * Heights: KPI cards, filters and headers keep theirs; charts keep theirs on a laptop, and on smaller screens stay
   * between 240 px and 440 px (tablet) / 400 px (phone), so one chart never takes more than about a screen. */
  var SMALL = { kpi: 1, filter: 1, gauge: 1 };
  function breakpoint(width) {
    if (width >= 1100) return { name: 'laptop', cols: 12 };
    if (width >= 640) return { name: 'tablet', cols: 6 };
    return { name: 'phone', cols: 2 };
  }
  function fit(blocks, width) {
    var bp = breakpoint(width), C = bp.cols, out = [];
    if (C === 12) return { bp: bp.name, cols: 12, blocks: blocks.map(function (b) { return { span: Math.max(1, Math.min(12, +b.w || 12)), h: +b.h }; }) };
    var minOf = function (b) { return SMALL[b.chart] ? (C === 6 ? 2 : 1) : (C === 6 ? 3 : 2); };
    var spanOf = function (b) { var w = +b.w || 12; return b.chart === 'header' || w >= 6 ? C : Math.min(C, Math.max(minOf(b), Math.round(w * C / 12))); };
    var hOf = function (b) {
      if (SMALL[b.chart] || b.chart === 'header') return +b.h;
      return Math.max(240, Math.min(C === 6 ? 440 : 400, +b.h));
    };
    rows(blocks).forEach(function (r) {
      var spans = [], i;
      var same = r.length > 1 && r.every(function (x) { return +x.w === +r[0].w && spanOf(x) < C; });
      if (same) {                                      // spread evenly: as few lines as fit, same count per line
        var k = Math.max(1, Math.floor(C / spanOf(r[0]))), lines = Math.ceil(r.length / k), per = Math.ceil(r.length / lines);
        for (i = 0; i < r.length; i += per) {
          var n = Math.min(per, r.length - i), base = Math.floor(C / n), extra = C - base * n;
          for (var j = 0; j < n; j++) spans.push(base + (j >= n - extra ? 1 : 0));
        }
      } else {                                         // keep order, wrap, stretch the last block of each line
        var used = 0;
        r.forEach(function (x, n) {
          var s = spanOf(x);
          if (used + s > C) { spans[n - 1] += C - used; used = 0; }
          spans.push(s); used += s;
        });
        spans[spans.length - 1] += C - used;
      }
      r.forEach(function (x, n) { out.push({ span: spans[n], h: hOf(x) }); });
    });
    return { bp: bp.name, cols: C, blocks: out };
  }

  return { check: check, fit: fit, rows: rows, breakpoint: breakpoint, GROUPS: GROUPS };
});
