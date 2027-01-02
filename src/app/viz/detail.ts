/* viz/detail.ts — the «Detail table»: single rows, asked of the source when a reader filters.
 *
 *   var t = DixiDetail.make({ id, def, ask, page, today, asOf });  t.mount(el);  t.refresh();
 *     def     { columns: [{ name, label, type, format?, plain? }], date?, find?: [names], days? }   as in spec.json «detail»
 *     ask(q)  → Promise of { rows, more, at, none? } or { n }; q = { filters, sort, count?, fresh? }   wire(id) asks the page around a report
 *     page()  → { filters, off, period }: what the filters of the page ask of this table, and the names of those that do not reach it
 *
 * The table remembers what was chosen in it when its place on the page is drawn again. It asks by itself only when the question changed,
 * and shows what it has until the new rows are there. What may be asked is decided by the server (query/detail.ts), not here.
 * Browser: window.DixiDetail (needs window.DixiQuery, DixiLook and DixiViz). Node: require('./viz/detail.js') for the tests. */
import type { Dict } from '../types/core.js';
import type { Filter } from '../types/view.js';
import Q = require('../query/engine.js');
import L = require('../query/look.js');
import V = require('./viz.js');

interface Column { name: string; label: string; type: string; format?: string; /** A number that only names something: no thousands separators. */ plain?: boolean }
interface Def { columns: Column[]; date?: string; find?: string[]; days?: number }
interface Cond { col: string; op: string; value: any }
/** The period chosen in the table itself: the last days, a period with a name, two dates, or every day (only to look something up). */
interface Period { days?: number; rel?: string; from?: string; to?: string; all?: boolean }
interface Page { filters: Filter[]; off: string[]; period: boolean }

var MIN_PREFIX = 3, WAIT = 300, SLOW = 4000, ACK = 2500;
var SIGN_IN = 'Sign in to Dixi and open this report to see the rows.';
var OPS: Dict<[string, string][]> = { string: [['eq', 'is'], ['prefix', 'starts with'], ['contains', 'contains']], number: [['eq', '='], ['gte', '≥'], ['lte', '≤']], boolean: [['eq', 'is']] };
var RELS = ['mtd', 'ty', 'ly', 'l3', 'l12'];
function esc(s: any) { return V.esc(s); }
function int(n: number) { return n.toLocaleString('en-US'); }

/* ── a cell ─────────────────────────────────────────────────────────────── */
function cell(c: Column, v: any): string {
  if (v === null || v === undefined || v === '') return '';
  if (c.type === 'date') { var s = String(v), t = /^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2})/.exec(s); return /^\d{4}-\d{2}-\d{2}/.test(s) ? Q.levelLabel(s.slice(0, 10), 'day') + (t && t[1] !== '00:00' ? ' ' + t[1] : '') : s; }
  if (c.type === 'boolean') return v === true || Number(v) === 1 || v === 'true' ? 'Yes' : 'No';
  if (c.type !== 'number' || c.plain || !isFinite(Number(v))) return String(v);
  var n = Number(v); if (L.isDuration(c.format)) return L.duration(n, c.format!);
  if (c.format === 'pct') return (n * 100).toLocaleString('en-US', { maximumFractionDigits: 2 }) + '%';
  return c.format === 'money' ? (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : n.toLocaleString('en-US', { maximumFractionDigits: 4 });
}

/* ── the question ───────────────────────────────────────────────────────── */
/** Is a value of a look-up column asked for? Then the source finds it without a period. */
function looksUp(def: Def, conds: Cond[]) { return conds.some(function (c) { return (def.find || []).indexOf(c.col) >= 0 && (c.op === 'eq' || c.op === 'prefix' && String(c.value).length >= MIN_PREFIX); }); }
/** The period the table works with: the chosen one; by itself the last days, or every day while something is looked up. */
function periodOf(def: Def, conds: Cond[], per: Period | null): Period {
  var look = looksUp(def, conds); if (per && !(per.all && !look)) return per; return look ? { all: true } : { days: def.days || 30 };
}
/** wide: somebody looks for a value in all dates, although the page shows one period. */
function question(def: Def, conds: Cond[], per: Period | null, sort: Dict | null, pg: Page, today: string, wide?: boolean) {
  var all = wide && pg.period && looksUp(def, conds), fs: any[] = pg.filters.filter(function (f: any) { return !all || f.col !== def.date; });
  if (def.date && !pg.period) {
    var p = periodOf(def, conds, per);
    if (p.days) fs.push({ col: def.date, op: 'span', from: Q.shiftLevel(today, 'day', 1 - p.days), to: Q.shiftLevel(today, 'day', 1) });
    else if (p.rel) fs.push({ col: def.date, op: 'rel', rel: p.rel });
    else if (p.from && p.to) fs.push({ col: def.date, op: 'span', from: p.from, to: Q.shiftLevel(p.to, 'day', 1) });
  }
  conds.forEach(function (c) { fs.push({ col: c.col, op: c.op, value: c.value }); });
  return { filters: fs, sort: sort || undefined };
}

/* ── the table ──────────────────────────────────────────────────────────── */
function make(o: { id: string; title?: string; def: Def; ask: (q: Dict) => Promise<any>; page: () => Page; today: string; asOf?: string }) {
  var def = o.def, col: Dict<Column> = {}, conds: Cond[] = [], per: Period | null = null, sort: Dict | null = null, wide = false;
  def.columns.forEach(function (c) { col[c.name] = c; });
  var el: any = null, asked = '', seq = 0, got: any = null, count: number | null = null, busy = false, failed = '', slow: any = 0, later: any = 0;
  var can = def.columns.filter(function (c) { return !!OPS[c.type]; }).sort(function (a, b) { return Number((def.find || []).indexOf(b.name) >= 0) - Number((def.find || []).indexOf(a.name) >= 0); });
  var at = can[0] ? can[0].name : '';
  var q = function (s: string): any { return el && el.querySelector(s); };

  function mount(into: any) {
    el = into;
    el.innerHTML = '<div class="dxd"><div class="dxd-b"></div><div class="dxd-c" hidden></div><div class="dxd-t" tabindex="0" role="region" aria-label="Rows"></div><div class="dxd-s"><span class="dxd-m" role="status"></span><span class="dxd-w"></span></div></div>';
    el.onclick = click; el.onchange = change; el.onkeydown = function (e: any) { if (e.key === 'Enter' && e.target.hasAttribute('data-v')) { e.preventDefault(); add(); } };
    bar(); chips(); body(); say(); refresh();
  }
  /* ── what a reader can choose ── */
  function bar() {
    var pg = o.page(), p = periodOf(def, conds, per), now = p.all ? 'all' : p.rel ? p.rel : p.from ? 'custom' : 'd' + p.days, out = '';
    if (def.date && !pg.period) {
      var days = [7, 30, 90].concat(def.days && [7, 30, 90].indexOf(def.days) < 0 ? [def.days] : []).sort(function (a, b) { return a - b; });
      var opts = days.map(function (n) { return ['d' + n, 'Last ' + n + ' days']; }).concat(RELS.map(function (r) { return [r, Q.RELATIVE[r]]; }), [['custom', 'Custom dates…']], looksUp(def, conds) ? [['all', 'All dates']] : []);
      out += '<label class="dxd-l"><span>' + esc(V.own(col[def.date] ? col[def.date].label : 'Date')) + '</span><select data-p aria-label="Period of the rows">' + opts.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === now ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join('') + '</select></label>';
      if (now === 'custom') out += '<label class="dxd-l"><span>From</span><input type="date" data-from max="' + o.today + '" value="' + esc(p.from || '') + '"></label><label class="dxd-l"><span>To</span><input type="date" data-to max="' + o.today + '" value="' + esc(p.to || '') + '"></label>';
    }
    if (can.length) {
      var c = col[at], ops = OPS[c.type], look = (def.find || []).indexOf(at) >= 0;
      out += '<span class="dxd-f"><select data-col aria-label="Column to filter">' + can.map(function (x) { return '<option value="' + esc(x.name) + '"' + (x.name === at ? ' selected' : '') + '>' + esc(V.own(x.label)) + '</option>'; }).join('') + '</select>'
        + '<select data-op aria-label="Comparison">' + ops.map(function (x) { return '<option value="' + x[0] + '"' + (look && x[0] === 'eq' ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join('') + '</select>'
        + (c.type === 'boolean' ? '<select data-v aria-label="Value"><option value="1">Yes</option><option value="0">No</option></select>'
          : '<input data-v aria-label="Value" maxlength="400" autocomplete="off"' + (c.type === 'number' ? ' type="number" step="any"' : ' type="text"') + ' placeholder="' + (look ? def.date && !pg.period ? 'Look up in all dates' : 'Value to look up' : 'Value') + '">')
        + '<button type="button" data-add>Filter</button></span>';
    }
    q('.dxd-b').innerHTML = out;
  }
  function word(c: Cond) { var x = col[c.col], op = OPS[x.type].filter(function (y) { return y[0] === c.op; })[0]; return esc(V.own(x.label)) + ' ' + esc(op ? op[1] : c.op) + ' <b translate="no">' + esc(x.type === 'boolean' ? Number(c.value) ? 'Yes' : 'No' : c.value) + '</b>'; }
  function chips() {
    // The page shows one period: a value to look up is searched in it first, and in all dates when the reader says so.
    var b = q('.dxd-c'), may = !!def.date && o.page().period && looksUp(def, conds); b.hidden = !conds.length; if (!looksUp(def, conds)) wide = false;
    b.innerHTML = conds.length ? '<span>Only this table:</span>' + conds.map(function (c, i) { return '<button type="button" data-rm="' + i + '" title="Remove this filter">' + word(c) + ' <i aria-hidden="true">✕</i></button>'; }).join('')
      + (may ? '<button type="button" data-wide aria-pressed="' + wide + '">' + (wide ? 'In all dates <i aria-hidden="true">✕</i>' : 'Search all dates') + '</button>' : '') : '';
  }
  function add() {
    var v = q('[data-v]'), op = q('[data-op]').value, x = col[at], val: any = String(v.value).trim();
    if (val === '' || x.type === 'number' && !isFinite(Number(val))) { v.focus(); return; }
    if (x.type !== 'string') val = Number(val);
    conds = conds.filter(function (c) { return !(c.col === at && (c.op === op || c.op === 'eq' || op === 'eq')); }).concat([{ col: at, op: op, value: val }]);
    bar(); chips(); refresh(true); var f = q('[data-v]'); if (f) f.focus();
  }
  function click(e: any) {
    var t = e.target.closest('button'); if (!t) return;
    if (t.hasAttribute('data-add')) return add();
    if (t.hasAttribute('data-rm')) { conds.splice(+t.getAttribute('data-rm'), 1); bar(); chips(); var n = q('[data-rm]') || q('[data-v]'); if (n) n.focus(); return refresh(true); }
    if (t.hasAttribute('data-wide')) { wide = !wide; chips(); q('[data-wide]').focus(); return refresh(true); }
    if (t.hasAttribute('data-again')) { asked = ''; return refresh(true, true); }
    if (t.hasAttribute('data-sort')) {
      var k = t.getAttribute('data-sort'), was = sort || (def.date ? { col: def.date, dir: 'desc' } : {}) as Dict, first = col[k].type === 'string' ? 'asc' : 'desc';
      sort = { col: k, dir: was.col === k ? was.dir === 'asc' ? 'desc' : 'asc' : first }; body(); refresh(true);
      [].forEach.call(el.querySelectorAll('[data-sort]'), function (b: any) { if (b.getAttribute('data-sort') === k) b.focus(); });
    }
  }
  function change(e: any) {
    var t = e.target, a: any, b: any;
    if (t.hasAttribute('data-col')) { at = t.value; bar(); var v = q('[data-v]'); if (v) v.focus(); return; }
    if (t.hasAttribute('data-p')) {
      per = t.value === 'all' ? { all: true } : t.value === 'custom' ? { from: Q.shiftLevel(o.today, 'day', -6), to: o.today } : /^d\d+$/.test(t.value) ? { days: +t.value.slice(1) } : { rel: t.value };
      bar(); q(per.from ? '[data-from]' : '[data-p]').focus(); return refresh(true);
    }
    if (t.hasAttribute('data-from') || t.hasAttribute('data-to')) { a = q('[data-from]').value; b = q('[data-to]').value; if (a && b) { per = a <= b ? { from: a, to: b } : { from: b, to: a }; refresh(); } }
  }
  /* ── asking ── */
  var inBar: any = null;
  /** Ask when the question is another one than the last. now: at once, not after the hand rests. */
  function refresh(now?: boolean, fresh?: boolean) {
    if (!el) return;
    var pg = o.page(), x: Dict = question(def, conds, per, sort, pg, o.today, wide), key = JSON.stringify(x);
    if (inBar !== pg.period) { inBar = pg.period; bar(); chips(); }
    if (key === asked && !fresh) return say();
    asked = key; clearTimeout(later); later = setTimeout(function () { go(x, fresh); }, now || !got ? 0 : WAIT);
  }
  function go(x: Dict, fresh?: boolean) {
    var my = ++seq, mine = function () { return my === seq; };
    busy = true; failed = ''; count = null; clearTimeout(slow); say(); var t = q('.dxd-t'); if (t) t.setAttribute('aria-busy', 'true');
    slow = setTimeout(function () { if (mine() && busy) say('Still waiting for the source. A data warehouse that was idle needs a moment to start.'); }, SLOW);
    o.ask(Object.assign({}, x, fresh ? { fresh: true } : {})).then(function (r) {
      if (!mine()) return; busy = false; got = r; body(); say();
      // How many there are is a second question, asked only when the table cannot show them all.
      if (r.more) o.ask(Object.assign({}, x, { count: true }, fresh ? { fresh: true } : {})).then(function (n) { if (mine() && n && typeof n.n === 'number') { count = n.n; say(); } }, function () { /* the rows are there, only their number is not */ });
    }, function (e) { if (!mine() || e && e.newer) return; busy = false; got = null; failed = (e && e.message) || String(e); body(); say(); });
  }
  /* ── showing ── */
  function body() {
    var t = q('.dxd-t'); if (!t) return; t.removeAttribute('aria-busy');
    if (!got) { t.innerHTML = '<div class="dxd-e">' + (failed ? esc(failed) : 'Loading rows…') + '</div>'; return; }
    if (!got.rows.length) { t.innerHTML = '<div class="dxd-e">' + (got.none ? 'No rows of this table are assigned to you. Ask the report owner for access.' : 'No rows match. Change the period or remove a filter.') + '</div>'; return; }
    var by: Dict = sort || (def.date ? { col: def.date, dir: 'desc' } : {});
    t.innerHTML = '<table><thead><tr>' + def.columns.map(function (c) {
      var on = by.col === c.name, n = c.type === 'number' && !c.plain;
      return '<th' + (n ? ' class="n"' : '') + (on ? ' aria-sort="' + (by.dir === 'asc' ? 'ascending' : 'descending') + '"' : '') + '><button type="button" data-sort="' + esc(c.name) + '" title="Sort by this column">' + esc(V.own(c.label)) + (on ? '<i aria-hidden="true">' + (by.dir === 'asc' ? ' ▲' : ' ▼') + '</i>' : '') + '</button></th>';
    }).join('') + '</tr></thead><tbody translate="no">' + got.rows.map(function (r: any[]) {
      return '<tr>' + def.columns.map(function (c, i) { var s = cell(c, r[i]); return '<td' + (c.type === 'number' && !c.plain ? ' class="n"' : '') + (s.length > 60 ? ' title="' + esc(s) + '"' : '') + '>' + esc(s) + '</td>'; }).join('') + '</tr>';
    }).join('') + '</tbody></table>';
  }
  function say(wait?: string) {
    var m = q('.dxd-m'); if (!m) return;
    var n = got && got.rows.length, off = o.page().off;
    var rows = busy ? wait || (got ? 'Updating…' : '') : !got ? '' : got.more ? 'First ' + int(n) + (count !== null ? ' of ' + int(count) : '') + ' rows' : n === 1 ? '1 row' : int(n) + ' rows';
    if (off.length) rows += (rows ? ' · ' : '') + 'Not filtered by ' + off.map(V.bare).join(', ');
    if (m.textContent !== rows) m.textContent = rows; m.title = rows;
    var d = got && got.at ? new Date(got.at) : null, two = function (x: number) { return (x < 10 ? '0' : '') + x; };
    q('.dxd-w').innerHTML = (d && !busy ? (o.asOf ? esc('Charts as of ' + o.asOf) + ' · ' : '') + esc('Rows as of ' + two(d.getHours()) + ':' + two(d.getMinutes())) : '') + (busy || failed === SIGN_IN ? '' : ' <button type="button" data-again title="Ask the source again">' + (failed ? 'Try again' : 'Refresh') + '</button>');
  }
  return { mount: mount, refresh: refresh };
}

/* ── how a report asks ──────────────────────────────────────────────────── */
/** Ask the page of Dixi around this one (lib/rowsbridge.ts). Nobody answers: this is a share link, a downloaded file or an e-mail. */
function wire(id: string): (q: Dict) => Promise<any> {
  var n = 0, open: Dict = {}, tag = id + ':' + Math.random().toString(36).slice(2) + ':';
  window.addEventListener('message', function (e: any) {
    var d = e.data, x = e.source === window.parent && d && d.dixi === 'rows-answer' && open[d.n]; if (!x) return;
    clearTimeout(x.t); if (d.got) return; delete open[d.n];
    if (d.ok) x.ok(d.body); else x.no(new Error((d.body && d.body.error) || 'The rows could not be loaded.'));
  });
  return function (q: Dict) {
    return new Promise(function (ok, no) {
      if (window.parent === window) return no(new Error(SIGN_IN));
      var k = tag + (++n);
      Object.keys(open).forEach(function (o) { if (open[o].count === !!q.count) { clearTimeout(open[o].t); open[o].no({ newer: true }); delete open[o]; } });
      open[k] = { ok: ok, no: no, count: !!q.count, t: setTimeout(function () { delete open[k]; no(new Error(SIGN_IN)); }, ACK) };
      window.parent.postMessage(Object.assign({}, q, { dixi: 'rows', n: k, block: id }), '*');
    });
  };
}

var CSS = '.dxd{height:100%;display:flex;flex-direction:column;gap:6px;font-size:calc(12.5px*var(--dx-size,1));color:var(--text,#16123F)}'
  + '.dxd select,.dxd input,.dxd button{font:inherit;color:inherit}.dxd-b{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center}.dxd-l,.dxd-f{display:inline-flex;gap:6px;align-items:center;min-width:0}.dxd-l span{color:var(--muted,#7a849c)}'
  + '.dxd-b select,.dxd-b input,.dxd-b button{height:30px;border:1px solid var(--line,#d9deea);border-radius:7px;background:var(--surface,#fff);padding:0 8px;min-width:0;max-width:200px}.dxd-f input{width:150px}.dxd-f input,.dxd-f select{flex:0 1 auto}'
  + '.dxd-b button{cursor:pointer;font-weight:600;color:var(--brand,#4C3FE0);border-color:currentColor}.dxd button:focus-visible,.dxd select:focus-visible,.dxd input:focus-visible,.dxd-t:focus-visible{outline:2px solid var(--brand,#4C3FE0);outline-offset:1px}'
  + '.dxd-c{display:flex;flex-wrap:wrap;gap:6px;align-items:center;color:var(--muted,#7a849c)}.dxd-c[hidden]{display:none}.dxd-c button{border:0;border-radius:999px;padding:3px 10px;cursor:pointer;background:var(--brand-soft,#e4e1fc);color:var(--brand-ink,#2a1f9e)}.dxd-c i{font-style:normal;margin-left:4px}'
  + '.dxd-t{flex:1;min-height:60px;overflow:auto;border:1px solid var(--line,#e3e6ef);border-radius:8px}.dxd-t[aria-busy=true]{opacity:.55}.dxd-t table{border-collapse:separate;border-spacing:0;min-width:100%}'
  + '.dxd-t th{position:sticky;top:0;background:var(--surface-2,#f6f7fb);border-bottom:1px solid var(--line,#e3e6ef);padding:0;text-align:left}.dxd-t th button{width:100%;border:0;background:none;padding:7px 10px;font-weight:650;text-align:inherit;cursor:pointer;white-space:nowrap}.dxd-t th i{font-style:normal;font-size:.8em;color:var(--brand,#4C3FE0)}'
  + '.dxd-t td{padding:5px 10px;border-bottom:1px solid var(--line,#eef0f5);white-space:nowrap;max-width:320px;overflow:hidden;text-overflow:ellipsis}.dxd-t .n{text-align:right;font-variant-numeric:tabular-nums}.dxd-t tbody tr:hover td{background:var(--surface-2,#f8f9fc)}'
  + '.dxd-e{padding:22px 14px;color:var(--muted,#7a849c);text-align:center}.dxd-s{display:flex;flex-wrap:wrap;gap:2px 12px;justify-content:space-between;color:var(--muted,#7a849c);font-size:.93em}.dxd-m{min-width:0}.dxd-s button{border:0;background:none;padding:0 2px;color:var(--brand,#4C3FE0);text-decoration:underline;cursor:pointer}'
  + '@media (max-width:640px){.dxd-b select,.dxd-b input,.dxd-b button{height:40px;font-size:16px}.dxd-f{flex-wrap:wrap}.dxd-c button,.dxd-s button{min-height:32px}}@media print{.dxd-b,.dxd-s button{display:none}}';

export = { make, wire, cell, question, periodOf, looksUp, CSS, SIGN_IN };
