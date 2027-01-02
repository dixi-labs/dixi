// detail.client.ts — the «Detail table» of the Dashboard Builder: its settings, and its rows while somebody draws. Served as detail.client.js,
// before builder.js, which calls DIXI_DETAILS.make(h). The table itself is viz/detail.ts, the same one a report shows.
//   block.view = { model, modelName }   block.detail = { cols: names in order, date?, find?: [names], days }      kept by query/detail.ts, clean
(function () {
  'use strict';
  var D = window.DixiDetail, MOST = 40, FIND = 5, FIRST = 8, DAYS: [number, string][] = [[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [366, 'Last 366 days']];

  /** h = { esc, models: the loaded ones by id, load(id) → promise, used() → models of the charts, block(i), changed(b), redraw(), reader(block), today(), queued(job) } */
  function make(h: any) {
    var esc = h.esc, LIST: any = null, ASKED: Dict = {}, TABLES: Dict = {}, own = function (s: any): string { return window.DixiViz ? window.DixiViz.own(String(s)) : String(s); };
    var fields = function (b: any): any[] { var m = b.view && h.models[b.view.model]; return m ? m.fields : []; };
    var fld = function (label: string, ctl: string) { return '<label class="fld">' + label + ctl + '</label>'; };
    var select = function (k: string, now: any, list: [any, string][]) { return '<select data-dt="' + k + '">' + list.map(function (x) { return '<option value="' + esc(x[0]) + '"' + (String(x[0]) === String(now) ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join('') + '</select>'; };

    /* ── the settings ── */
    /** What a table over this model starts with: its date and its first columns. */
    function start(m: any): Dict {
      var dates = m.fields.filter(function (f: any) { return f.type === 'date'; }).map(function (f: any) { return f.name; }), date = dates.indexOf(m.dateFilter) >= 0 ? m.dateFilter : dates[0];
      var cols = (date ? [date] : []).concat(m.fields.map(function (f: any) { return f.name; }).filter(function (n: string) { return n !== date; })).slice(0, FIRST), o: Dict = { cols: cols, days: 30 };
      if (date) o.date = date; return o;
    }
    function panel(b: any): string {
      if (!LIST) { LIST = []; fetch('../_models/list').then(function (r) { return r.json(); }).then(function (j: any) { LIST = (j.models || []).slice(); }, function () { LIST = []; }).then(h.redraw); }
      var used = h.used(), ids = used.map(function (m: any) { return m.id; }), v = b.view || {}, d = b.detail;
      var all: [any, string][] = used.map(function (m: any) { return [m.id, own(m.name)]; }).concat(LIST.filter(function (m: any) { return ids.indexOf(m.id) < 0; }).map(function (m: any) { return [m.id, own(m.name)]; }));
      if (v.model && !all.some(function (x) { return x[0] === v.model; })) all.unshift([v.model, own(v.modelName || v.model)]);
      var out = fld('Model', select('model', v.model || '', ([['', 'Select a model…']] as [any, string][]).concat(all)));
      if (!v.model) return out + '<p class="note">The table shows single rows of a model. They stay in the source, which is asked when a reader filters.</p>';
      if (!h.models[v.model] && !ASKED[v.model]) { ASKED[v.model] = 1; Promise.resolve(h.load(v.model)).then(h.redraw); }
      var fs = fields(b); if (!fs.length || !d) return out + '<p class="note">Loading…</p>';
      var by: Dict = {}; fs.forEach(function (f: any) { by[f.name] = f; });
      var row = function (f: any, on: boolean, i: number) {
        var look = on && (f.type === 'string' || (f.type === 'number' && f.role !== 'measure')), is = (d.find || []).indexOf(f.name) >= 0;
        return '<div class="dt-row"><label class="tick"><input type="checkbox" data-dt="col:' + esc(f.name) + '"' + (on ? ' checked' : '') + '><span>' + esc(own(f.label)) + '</span></label>'
          + (look ? '<button type="button" class="btn sm" data-dt="find:' + esc(f.name) + '" aria-pressed="' + is + '" title="Readers can look up a value of this column in all dates">Look up</button>' : '')
          + (on && i ? '<button type="button" class="btn sm" data-dt="up:' + esc(f.name) + '" title="Move this column left" aria-label="Move ' + esc(f.label) + ' left">↑</button>' : '') + '</div>';
      };
      var gone = d.cols.filter(function (n: string) { return !by[n]; }), dates = fs.filter(function (f: any) { return f.type === 'date'; }), must = h.models[v.model].dateFilter;
      out += '<div class="fld" role="group" aria-label="Columns"><span>Columns (' + d.cols.length + ' of at most ' + MOST + ')</span><div class="dt-cols">'
        + d.cols.filter(function (n: string) { return by[n]; }).map(function (n: string, i: number) { return row(by[n], true, i); }).join('') + fs.filter(function (f: any) { return d.cols.indexOf(f.name) < 0; }).map(function (f: any) { return row(f, false, 0); }).join('') + '</div></div>';
      if (gone.length) out += '<p class="note err">No longer in the model: ' + esc(gone.join(', ')) + '. <button type="button" class="btn sm" data-dt="gone">Remove</button></p>';
      if (dates.length) out += fld('Date of the rows', select('date', d.date || '', dates.map(function (f: any) { return [f.name, own(f.label)] as [any, string]; }).concat(must ? [] : [['', 'No period (small tables only)']])));
      if (d.date) out += fld('Period it opens with', select('days', d.days, DAYS)) + '<p class="note">A period filter of the page on this date takes its place.</p>';
      return out + '<p class="note">“Look up” finds a value in all dates, such as an order number. Select it for at most ' + FIND + ' columns, where one value has only a few rows.</p>';
    }
    /** A control of the panel was used. → was it one of these? */
    function act(k: string, b: any, v: any): void {
      var at = k.indexOf(':'), what = at < 0 ? k : k.slice(0, at), name = at < 0 ? '' : k.slice(at + 1), d = b.detail && JSON.parse(JSON.stringify(b.detail));
      if (what === 'model') {
        delete b.detail; if (!v) { delete b.view; return h.changed(b); }
        var m = LIST.concat(h.used()).filter(function (x: any) { return x.id === v; })[0]; b.view = { model: v, modelName: m ? m.name : '' };
        Promise.resolve(h.load(v)).then(function () { var x = h.models[v]; if (!b.view || b.view.model !== v || b.detail) return; if (x) b.detail = start(x); h.changed(b); }); return;
      }
      if (!d) return;
      if (what === 'col') { if (v && d.cols.length < MOST) d.cols.push(name); if (!v && d.cols.length > 1) d.cols = d.cols.filter(function (n: string) { return n !== name; }); }
      if (what === 'gone') { var has = fields(b).map(function (f: any) { return f.name; }), left = d.cols.filter(function (n: string) { return has.indexOf(n) >= 0; }); d.cols = left.length ? left : start(h.models[b.view.model]).cols; if (has.indexOf(d.date) < 0) delete d.date; }
      if (what === 'up') { var i = d.cols.indexOf(name); if (i > 0) { d.cols.splice(i, 1); d.cols.splice(i - 1, 0, name); } }
      if (what === 'find') { var f = d.find || []; d.find = f.indexOf(name) >= 0 ? f.filter(function (n: string) { return n !== name; }) : f.length < FIND ? f.concat(name) : f; }
      if (what === 'date') { if (v) d.date = v; else delete d.date; }
      if (what === 'days') d.days = +v;
      d.find = (d.find || []).filter(function (n: string) { return d.cols.indexOf(n) >= 0; }); if (!d.find.length) delete d.find;
      b.detail = d; h.changed(b);
    }

    /* ── its rows ── */
    function live(b: any, el: any) {
      if (!h.models[b.view.model]) { el.innerHTML = '<div class="dxb-msg">Loading…</div>'; return Promise.resolve(h.load(b.view.model)).then(function () { if (!el.isConnected) return; if (h.models[b.view.model]) live(b, el); else el.innerHTML = '<div class="dxb-msg">The model of this table was deleted or is not shared with you (Build access).</div>'; }); }
      var key = JSON.stringify([b.view.model, b.detail, h.models[b.view.model].version]), x = TABLES[b.id];
      if (!x || x.key !== key) {
        var by: Dict = {}, d = b.detail; fields(b).forEach(function (f: any) { by[f.name] = f; });
        var cols = d.cols.filter(function (n: string) { return by[n]; }).map(function (n: string) { var f = by[n]; return { name: n, label: f.label, type: f.type, format: f.format, plain: f.type === 'number' && f.role !== 'measure' }; });
        if (!cols.length) { el.innerHTML = '<div class="dxb-msg">Select the columns of this table.</div>'; return; }
        x = TABLES[b.id] = { key: key, b: b, t: D.make({ id: b.id, today: h.today(), def: { columns: cols, date: d.date, find: d.find, days: d.days }, ask: asker(b.view.model, d),
          page: function () { var y = x.b; return h.reader({ id: y.id, page: y.page, nofilter: y.nofilter, view: y.view, date: d.date }); } }) };
      }
      x.b = b; el.removeAttribute('data-dxb');
      if (x.el === el && el.firstChild && el.firstChild.className === 'dxd') x.t.refresh(); else { x.el = el; x.t.mount(el); }
    }
    /** The rows as this person may see them. A newer question ends the one before. */
    function asker(model: string, d: any) {
      var now: Dict = {};
      return function (q: any) {
        var k = q.count ? 'n' : 'r', c = new AbortController(); if (now[k]) now[k].abort(); now[k] = c;
        // In line with the charts: one person asks the source two questions at a time.
        return h.queued(function () {
          if (c.signal.aborted) return Promise.reject({ name: 'AbortError' });
          return fetch('../_models/detail', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: c.signal,
            body: JSON.stringify(Object.assign({ id: model, detail: d, extra: q.filters.map(function (f: any) { return f.col; }) }, q)) })
            .then(function (r) { return r.json().then(function (j: any) { if (r.ok) return j; var e: any = new Error(j.error || 'HTTP ' + r.status); e.status = r.status; throw e; }); });
        }).catch(function (e: any) { throw e.name === 'AbortError' ? { newer: true } : e; });
      };
    }
    return { panel: panel, act: act, live: live, refresh: function () { Object.keys(TABLES).forEach(function (id) { var x = TABLES[id]; if (x.el && x.el.isConnected) x.t.refresh(); }); } };
  }
  window.DIXI_DETAILS = { make: make };
})();
