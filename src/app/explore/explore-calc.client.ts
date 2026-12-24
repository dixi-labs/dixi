// explore-calc.client.ts — the calculated-field editor of Explore: write a formula, see what it gives, keep it.
// One box for both kinds. A formula with SUM, AVG… is one number per group; without them it is worked out for each row and
// becomes a field to group and filter by (text, dates, yes / no) or to aggregate (numbers). The person never has to choose:
// the line under the box says which one it is. Language: query/engine.js. Served as _models/calc.js, before canvas.js, which
// calls DIXI_CALC.open(o) with its own helpers. UI text is English; other languages come from the i18n layer.
(function () {
  'use strict';
  var Q = window.DixiQuery, V = window.DixiViz;
  // What a click in the list writes. The first name of each line is what people look for.
  var GROUPS = [
    ['Conditions', [['IF', 'one result or another, by a condition', 'IF  THEN  ELSE  END'], ['ELSEIF', 'another condition, before ELSE', 'ELSEIF  THEN '], ['AND · OR · NOT', 'join conditions', ' AND '],
      ['IN', '[Region] IN ("North", "South")', ' IN ("", "")'], ['ISNULL', 'TRUE when empty', 'ISNULL()'], ['IFNULL', 'IFNULL([Discount], 0)', 'IFNULL(, 0)']]],
    ['Totals', Q.AGG.map(function (x: any) { return [x, { SUM: 'total', AVG: 'average', MIN: 'lowest', MAX: 'highest', COUNT: 'filled values', COUNTD: 'different values' }[x as 'SUM'], x + '()']; })],
    ['Text functions', [['LEFT', 'LEFT([Code], 2)', 'LEFT(, 2)'], ['RIGHT', 'RIGHT([Code], 2)', 'RIGHT(, 2)'], ['CONTAINS', 'CONTAINS([Name], "outlet")', 'CONTAINS(, "")'], ['STARTSWITH', 'STARTSWITH([Code], "S")', 'STARTSWITH(, "")'],
      ['REPLACE', 'REPLACE([Code], "-", "")', 'REPLACE(, "", "")'], ['CONCAT', 'CONCAT([City], ", ", [Country])', 'CONCAT(, )'], ['UPPER · LOWER · TRIM', 'change the text', 'UPPER()'], ['LENGTH', 'number of characters', 'LENGTH()']]],
    ['Date functions', [['DATEDIFF', 'days from the first to the second', 'DATEDIFF("day", , )'], ['DATEADD', 'DATEADD("month", 1, [Order date])', 'DATEADD("month", 1, )'], ['TODAY', 'today', 'TODAY()'], ['DATE', 'DATE("2026-01-31")', 'DATE("")'],
      ['YEAR · QUARTER · MONTH', 'YEAR([Order date])', 'YEAR()'], ['WEEKDAY', '1 = Monday … 7 = Sunday', 'WEEKDAY()'], ['DAY · HOUR', 'part of a date', 'DAY()']]],
    ['Number functions', [['ROUND', 'ROUND([Net sales], 1)', 'ROUND(, 1)'], ['ABS', 'without the sign', 'ABS()'], ['FLOOR · CEILING', 'whole number below, above', 'FLOOR()']]]
  ];
  var KIND: Record<string, string> = { string: 'Text for each row. Use it to group, color and filter.', date: 'A date for each row. Use it to group and filter.', boolean: 'Yes or No for each row. Use it to group, color and filter.',
    number: 'A number for each row. It is added up by default; the aggregation can be changed in the view.' };

  /** o = { esc, modal, post, modelId, fields (registry), resolver, init, editing, names(name) → taken?, save(name, src, format) } */
  function open(o: any) {
    var esc = o.esc, E = o.editing;
    var list = Object.keys(o.fields).filter(function (k) { var f = o.fields[k]; return !f.proposed && !f.rows && f !== E; });
    var side = '<b class="xc-cg">Fields</b>' + list.map(function (k) { var f = o.fields[k]; return '<div data-ins="[' + esc(f.label) + ']"><span class="note">' + (f.type === 'date' ? 'Date' : f.type === 'number' ? '#' : 'Abc') + '</span> <span class="notranslate">' + esc(f.label) + '</span></div>'; }).join('')
      + GROUPS.map(function (g) { return '<b class="xc-cg">' + g[0] + '</b>' + g[1].map(function (x: any) { return '<div data-ins="' + esc(x[2]) + '" title="' + esc(/[[(]/.test(x[1]) ? V.own(x[1]) : x[1]) + '"><b class="notranslate">' + x[0] + '</b> <span class="note' + (/[[(]/.test(x[1]) ? ' notranslate' : '') + '">' + esc(x[1]) + '</span></div>'; }).join(''); }).join('');
    var parse = function (src: any) { return Q.parse(src, o.resolver(E), { rows: true }); };
    var timer: any;
    o.modal(E ? 'Edit calculated field' : 'Create calculated field', '<div class="xc-calc"><div><div class="xc-row"><input class="btn" id="xcn" style="flex:1;text-align:left" placeholder="Name" value="' + esc(E ? E.label : o.name) + '"><select class="sel" id="xcf" title="Number format"><option value="number">Number</option><option value="money">Currency</option><option value="pct">Percent</option>' + window.DixiLook.FORMAT_NAMES.slice(3).map(function (f: any) { return '<option value="' + f[0] + '">' + f[1] + '</option>'; }).join('') + '</select></div>'
      + '<textarea id="xcx" class="xc-code" spellcheck="false" placeholder="IF [Net sales] >= 500 THEN &quot;Large&quot; ELSE &quot;Small&quot; END">' + esc(o.init || '') + '</textarea><div id="xcv" class="note" style="margin-top:6px;min-height:18px"></div>'
      + '<div id="xcp" style="margin-top:6px"></div>'
      + '<div class="note" style="margin-top:6px">Saved as a local field of this view. "Add to model" submits it to the model owner. After approval, it is available to all views, dashboards and AI.</div></div>'
      + '<div><div class="note">Click to insert</div><div class="xc-lst" id="xcl">' + side + '</div></div></div>',
      [{ label: 'Cancel' }, { label: E ? 'Save' : 'Create', pri: 1, act: function (ov: any) {
        var name = ov.querySelector('#xcn').value.trim(), src = ov.querySelector('#xcx').value, err = '';
        if (!name) err = 'Enter a name.'; else if (/[[\]]/.test(name)) err = 'A name cannot contain [ or ].'; else if (o.names(name)) err = 'A field with this name already exists.';
        if (!err) { try { parse(src); } catch (e) { err = e.message; } }
        if (err) { ov.querySelector('#xcv').innerHTML = bad(err); return false; }
        o.save(name, src, ov.querySelector('#xcf').value);
      } }], function (ov: any) {
        var x = ov.querySelector('#xcx'), v = ov.querySelector('#xcv'), p = ov.querySelector('#xcp'), asked = 0;
        if (E) ov.querySelector('#xcf').value = E.fmt || 'number';
        var check = function () {
          clearTimeout(timer); asked++; p.innerHTML = '';
          var fmt = ov.querySelector('#xcf'); fmt.hidden = false;
          if (!x.value.trim()) { v.innerHTML = ''; return; }
          var i: any; try { i = Q.info(parse(x.value)); } catch (e) { v.innerHTML = bad(e.message); return; }
          fmt.hidden = i.type !== 'number';                        // a format is for numbers
          v.innerHTML = '<span style="color:var(--ok)">✓</span> <span>' + (i.level === 'row' ? KIND[i.type] : 'One number for each group of the view.') + '</span>';
          timer = setTimeout(function () { preview(x.value, i); }, 900);          // after a pause in typing: each preview is a query
        };
        var preview = function (src: any, i: any) {
          var my = ++asked, row = i.level === 'row', name = 'Preview ' + my, spec = { filters: o.filters(), calcs: o.calcs().concat(row ? [{ name: name, expr: src }] : []) };
          var ask = row ? o.post('_models/values', { id: o.modelId, col: name, spec: spec }) : o.post('_models/query', { id: o.modelId, spec: Object.assign(spec, { dims: [], measures: [{ expr: src }] }) });
          ask.then(function (j: any) {
            if (my !== asked || !ov.isConnected) return;
            var show = function (y: any) { return y === null || y === undefined ? '<span class="note">(empty)</span>' : typeof y === 'number' ? y.toLocaleString('en-US', { maximumFractionDigits: 4 }) : esc(String(y).slice(0, 80)); };
            if (!row) { p.innerHTML = '<span class="note">All rows:</span> <b class="notranslate">' + show((j.rows[0] || [])[0]) + '</b>'; return; }
            var r = j.rows.slice().sort(function (a: any, b: any) { return Number(b[1]) - Number(a[1]); });
            p.innerHTML = r.length ? '<table class="vz-xt"><tr><th class="rh">Value</th><th>Rows</th></tr>' + r.slice(0, 5).map(function (y: any) { return '<tr><td class="rh notranslate">' + show(y[0]) + '</td><td>' + Number(y[1]).toLocaleString('en-US') + '</td></tr>'; }).join('') + '</table>'
              + (r.length > 5 ? '<div class="note">' + (j.truncated ? 'More than 1,000' : r.length.toLocaleString('en-US')) + ' different values. The 5 most frequent are shown.</div>' : '') : '<span class="note">No rows for the current date filter.</span>';
          }).catch(function (e: any) { if (my === asked && ov.isConnected) p.innerHTML = '<span class="note"><span>Preview not available:</span> <span>' + esc(e.message) + '</span></span>'; });
        };
        x.addEventListener('input', check); check(); x.focus();
        ov.querySelector('#xcl').addEventListener('click', function (e: any) {
          var d = e.target.closest('[data-ins]'); if (!d) return;
          var t = d.getAttribute('data-ins'), s = x.selectionStart, gap = t.search(/\(\)|\(,| {2}|""/);
          x.value = x.value.slice(0, s) + t + x.value.slice(x.selectionEnd);
          var at = s + (gap < 0 ? t.length : gap + 1); x.focus(); x.setSelectionRange(at, at); check();          // the cursor waits where the first value goes
        });
      });
    function bad(m: any) { return '<span style="color:var(--err)">✕ <span>' + esc(m) + '</span></span>'; }
  }
  window.DIXI_CALC = { open: open };
})();
