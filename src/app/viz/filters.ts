/* viz/filters.ts — the filters a reader of a dashboard sets (the Builder design notes §2), and the pages they stand on.
 *
 *   block.filter = { kind: 'list' | 'period', on: [{ model, modelName?, col }], start?: Choice, back? }
 *     list     values of a field; nothing chosen = all of them
 *     period   a stretch of a date: { rel } | { year } | { from, to }; always one of them. It takes the PLACE of a chart's own period on
 *              that date («Last 12 months»), because the two together would show a part of the year somebody asked for.
 *     back     how many years before this one a report made from the dashboard carries; nothing earlier can be chosen
 *   block.page = 1, 2, …   0 = every page   (none = the first)
 *   block.nofilter = true: this chart stands outside the filters
 *
 * A filter works on the charts it is seen with: on its own page, or on all of them when it is on every page.
 * The server (builder/draft-page.ts) and the page (viz/board.ts) read these rules here, so that the data of a report holds what its
 * reader can ask for. Browser: window.DixiFilters (needs window.DixiQuery, DixiLook and DixiViz). Node: require('./viz/filters.js'). */
import type { Field, Fields, Filter, Value, ViewState } from '../types/view.js';
import type { Dict } from '../types/core.js';
import Q = require('../query/engine.js');
import L = require('../query/look.js');
import V = require('./viz.js');

/** What is chosen: values of a list, or a period in one of three ways. */
interface Choice { vals?: Value[]; rel?: string; year?: number; from?: string; to?: string }
interface FilterDef { kind: 'list' | 'period'; on: { model: string; modelName?: string; col: string }[]; start?: Choice; back?: number }
interface FilterBlock { id: string; title?: string; page?: number; filter: FilterDef }
interface ChartBlock { id?: string; page?: number; nofilter?: boolean; view: { model: string } }

var MAX_PAGES = 10, MAX_VALS = 500, BACK = [1, 2, 3, 5], START = 'ty';
var esc = function (s: any) { return V.esc(s); };
var iso = function (d: any) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !isNaN(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d ? String(d) : ''; };
var plain = function (v: any) { return v === null || typeof v === 'number' && isFinite(v) || typeof v === 'boolean' || typeof v === 'string' && v.length <= 400; };

/* ── reading what is stored ─────────────────────────────────────────────────────────────────── */
function choice(kind: string, c: any): Choice {
  c = c && typeof c === 'object' ? c : {};
  if (kind === 'list') return { vals: (Array.isArray(c.vals) ? c.vals : []).filter(plain).slice(0, MAX_VALS) };
  var y = Math.round(Number(c.year)); if (y >= 1900 && y <= 2200) return { year: y };
  var a = iso(c.from), b = iso(c.to); if (a && b) return a <= b ? { from: a, to: b } : { from: b, to: a };
  return { rel: Object.prototype.hasOwnProperty.call(Q.RELATIVE, c.rel) ? c.rel : START };
}
/** A filter as somebody sent it → what is kept of it, or null when it filters nothing. */
function clean(f: any): FilterDef | null {
  if (!f || typeof f !== 'object' || !Array.isArray(f.on)) return null;
  var seen: Dict = {}, on = f.on.filter(function (x: any) { return x && typeof x.model === 'string' && typeof x.col === 'string' && x.model && x.col && x.model.length <= 80 && x.col.length <= 200 && !seen[x.model] && (seen[x.model] = 1); }).slice(0, 10)
    .map(function (x: any) { var o: any = { model: x.model, col: x.col }; if (x.modelName) o.modelName = String(x.modelName).slice(0, 120); return o; });
  if (!on.length) return null;
  var kind: 'list' | 'period' = f.kind === 'period' ? 'period' : 'list', o: FilterDef = { kind: kind, on: on, start: choice(kind, f.start) };
  if (kind === 'period') o.back = back(f);
  return o;
}
/** The names of the pages; fewer than two are no pages at all. */
function pages(list: any): string[] {
  var p = (Array.isArray(list) ? list : []).slice(0, MAX_PAGES).map(function (n: any, i: number) { return String(n == null ? '' : n).trim().slice(0, 40) || 'Page ' + (i + 1); });
  return p.length > 1 ? p : [];
}
/** The page of a block: 0 = every page. n = how many there are. */
function pageOf(b: any, n?: number) { var p = Math.round(Number(b && b.page)); return b && b.page === 0 ? 0 : p >= 1 && (!n || p <= n) ? p : 1; }
/** Are two blocks ever seen together? */
function together(a: any, b: any) { var x = pageOf(a), y = pageOf(b); return !x || !y || x === y; }
function back(f: any) { var n = Number(f && f.back); return BACK.indexOf(n) >= 0 ? n : 1; }
/** The first day of the data a period filter reaches. */
function first(def: FilterDef, today: string) { return (Number(today.slice(0, 4)) - back(def)) + '-01-01'; }

/* ── what a filter asks for ─────────────────────────────────────────────────────────────────── */
function colOn(def: FilterDef, model: string) { var x = def.on.filter(function (o) { return o.model === model; })[0]; return x ? x.col : ''; }
/** A choice as a condition of a question; null = it leaves everything in. */
function toFilter(def: FilterDef, col: string, c: Choice, today: string): Filter | null {
  if (def.kind === 'list') return c.vals && c.vals.length ? { col: col, op: 'in', values: c.vals } : null;
  if (c.year) return { col: col, op: 'in', level: 'year', values: [c.year + '-01-01'] };
  if (c.from && c.to) return { col: col, op: 'span', from: c.from < first(def, today) ? first(def, today) : c.from, to: Q.shiftLevel(c.to, 'day', 1) };
  return { col: col, op: 'rel', rel: c.rel || START };
}
/** All a reader can choose from a period filter, as one condition: from the first of January «back» years ago until today. */
function reach(def: FilterDef, col: string): Filter { return { col: col, op: 'rel', rel: 'ty', back: 12 * back(def) }; }
/** Which of these filters work on a chart, and which it stands outside of. */
function split(filters: FilterBlock[], b: ChartBlock) {
  var on: { f: FilterBlock; col: string }[] = [], off: FilterBlock[] = [];
  filters.forEach(function (f) { if (!f.filter || !together(f, b)) return; var col = b.nofilter ? '' : colOn(f.filter, b.view.model); if (col) on.push({ f: f, col: col }); else off.push(f); });
  return { on: on, off: off };
}
/** The data of a report holds what its reader can ask for: the view loses its own period on a date a filter sets, and gets all of its reach. */
function wide(filters: FilterBlock[], b: ChartBlock, F: Fields, S: ViewState): Filter[] {
  return split(filters, b).on.filter(function (x) { return x.f.filter.kind === 'period'; }).map(function (x) { without(S, F, x.col); return reach(x.f.filter, x.col); });
}
/** The dates that filters move for at least one of these charts, all on one model. */
function dates(filters: FilterBlock[], charts: ChartBlock[]) {
  var out: string[] = [];
  charts.forEach(function (b) { split(filters, b).on.forEach(function (x) { if (x.f.filter.kind === 'period' && out.indexOf(x.col) < 0) out.push(x.col); }); });
  return out;
}
/** The view without its own period on a date: the one of the page takes its place. Weekdays, months of the year and a Top N stay. */
function without(S: ViewState, F: Fields, col: string) {
  S.sh.filters = S.sh.filters.filter(function (p) { var f = F[p.f]; return !(f && f.type === 'date' && !f.row && f.col === col && !p.top && Q.PARTS.indexOf(p.level!) < 0); });
}
/** The fields a filter can stand on: columns people see, no numbers to add up, no formulas. */
function usable(F: Fields): Field[] { return Object.keys(F).map(function (k) { return F[k]; }).filter(function (f) { return f.role === 'd' && !!f.col && !f.row && !f.expr && !f.local; }).sort(function (a, b) { return a.label.localeCompare(b.label); }); }
/** The same field in another model: the same column, or the same name, of the same type. */
function twin(F: Fields, like: Field | undefined) { if (!like) return ''; var l = usable(F).filter(function (f) { return f.type === like.type; }), x = l.filter(function (f) { return f.col === like.col; })[0] || l.filter(function (f) { return f.label.toLowerCase() === like.label.toLowerCase(); })[0]; return x ? x.col! : ''; }

/* ── in words, and the control ──────────────────────────────────────────────────────────────── */
function dayText(d: string) { return Q.levelLabel(d, 'day'); }
function valText(v: Value, f?: Field) { return v === null || v === undefined || v === '' ? '(empty)' : v === true ? 'Yes' : v === false ? 'No' : f && f.type === 'boolean' ? (Number(v) ? 'Yes' : 'No') : String(v); }
function markVal(v: Value, f?: Field) { var t = valText(v, f); return t === '(empty)' || f && f.type === 'boolean' ? V.part(t) : V.own(t); }
/** What is chosen, short enough for a button. */
function said(def: FilterDef, c: Choice, f?: Field) {
  if (def.kind === 'period') return c.year ? V.own(c.year) : c.from && c.to ? V.own(dayText(c.from) + ' – ' + dayText(c.to)) : V.part(Q.RELATIVE[c.rel || START]);
  var n = (c.vals || []).length; return !n ? V.part('All') : n <= 2 ? c.vals!.map(function (v) { return markVal(v, f); }).join(', ') : V.part(V.own(n) + ' selected');
}
var same = function (a: Choice, b: Choice) { var k = function (c: Choice) { return JSON.stringify([c.vals && c.vals.map(String).sort(), c.rel, c.year, c.from, c.to]); }; return k(a) === k(b); };
/** The periods to choose from: the usual ones, then whole years as far back as the data goes. */
function periods(def: FilterDef, today: string): { c: Choice; text: string }[] {
  var y = Number(today.slice(0, 4)), out = ['ty', 'ly', 'mtd', 'l7d', 'l30d', 'l3', 'l6', 'l12'].map(function (k) { return { c: { rel: k } as Choice, text: V.part(Q.RELATIVE[k]) }; });
  for (var i = 2; i <= back(def); i++) out.push({ c: { year: y - i }, text: V.own(y - i) });
  return out;
}
function button(id: string, def: FilterDef, c: Choice, name: string, f?: Field) {
  var on = def.kind === 'period' || !!(c.vals && c.vals.length);
  return '<button type="button" class="dxf-b' + (on ? ' on' : '') + '" data-dxf="' + esc(id) + '" aria-haspopup="dialog" aria-expanded="false" aria-label="' + esc(V.bare(name) + ': ' + V.bare(said(def, c, f))) + '"><span>' + esc(said(def, c, f)) + '</span><i aria-hidden="true">▾</i></button>';
}
/** The panel under the button. values: undefined = still loading; { error } = could not be read. */
function panel(def: FilterDef, c: Choice, today: string, values?: any, f?: Field, find?: string) {
  if (def.kind === 'period') {
    var lo = first(def, today), custom = !!(c.from && c.to);
    return '<div class="dxf-l">' + periods(def, today).map(function (p, i) { return '<label><input type="radio" name="dxfp" data-per="' + i + '"' + (same(p.c, c) ? ' checked' : '') + '><span>' + esc(p.text) + '</span></label>'; }).join('') + '</div>'
      + '<div class="dxf-d"><label>From<input type="date" data-from min="' + lo + '" max="' + today + '" value="' + (custom ? c.from : '') + '"></label><label>To<input type="date" data-to min="' + lo + '" max="' + today + '" value="' + (custom ? c.to : '') + '"></label><button type="button" data-custom>Apply</button></div>';
  }
  if (!values) return '<div class="dxf-m">Loading…</div>';
  if (values.error) return '<div class="dxf-m">' + esc(values.error) + '</div>';
  var have: Dict = {}, all = values.slice(), key = function (v: Value) { return v === null || v === undefined ? 'n' : 's' + String(v); };
  all.forEach(function (v: Value) { have[key(v)] = 1; }); (c.vals || []).forEach(function (v) { if (!have[key(v)]) all.push(v); });          // chosen before, and not in the data now: it can still be taken out
  var on: Dict = {}; (c.vals || []).forEach(function (v) { on[key(v)] = 1; });
  var q = String(find || '').trim().toLowerCase(), hits = all.map(function (v: Value, i: number) { return { v: v, i: i }; }).filter(function (x: any) { return !q || valText(x.v, f).toLowerCase().indexOf(q) >= 0; });
  return (all.length > 8 ? '<input type="search" class="dxf-s" placeholder="Search" aria-label="Search values" value="' + esc(find || '') + '">' : '')
    + '<div class="dxf-l"><label><input type="checkbox" data-all' + ((c.vals || []).length ? '' : ' checked') + '><span>All</span></label>' + hits.slice(0, 300).map(function (x: any) { return '<label><input type="checkbox" data-val="' + x.i + '"' + (on[key(x.v)] ? ' checked' : '') + '><span>' + esc(markVal(x.v, f)) + '</span></label>'; }).join('')
    + (hits.length > 300 ? '<div class="dxf-m">First 300 values. Search to find others.</div>' : !hits.length ? '<div class="dxf-m">No values.</div>' : '') + '</div>';
}
/** The values of a list in the order of its field. */
function sorted(vals: Value[], f?: Field) { return vals.slice().sort(L.comparer(f && f.order)); }

/** The pages of a dashboard as tabs, for the mouse and the arrow keys. at() = the open page, go(n) = open another. */
function tabs(el: any, names: string[], at: () => number, go: (n: number) => void) {
  el.hidden = names.length < 2; if (el.hidden) return;
  var show = function () { el.innerHTML = names.map(function (n, i) { var on = at() === i + 1; return '<button type="button" role="tab" data-page="' + (i + 1) + '" aria-selected="' + on + '" tabindex="' + (on ? 0 : -1) + '">' + esc(V.own(n)) + '</button>'; }).join(''); };
  var open = function (n: number, focus?: boolean) { go(n); show(); var b = el.querySelector('[aria-selected=true]'); if (b && focus) b.focus(); if (b && b.scrollIntoView) b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); };
  el.onclick = function (e: any) { var b = e.target.closest('[data-page]'); if (b) open(+b.getAttribute('data-page'), true); };
  el.onkeydown = function (e: any) {
    var n = e.key === 'ArrowRight' ? at() % names.length + 1 : e.key === 'ArrowLeft' ? (at() + names.length - 2) % names.length + 1 : e.key === 'Home' ? 1 : e.key === 'End' ? names.length : 0;
    if (n) { e.preventDefault(); open(n, true); }
  };
  show();
}

var CSS = '.dxf-b{display:flex;align-items:center;gap:8px;width:100%;height:32px;font:inherit;font-size:calc(13px*var(--dx-size,1));text-align:left;color:var(--text,#16123F);background:var(--surface,#fff);border:1px solid var(--line,#d9deea);border-radius:8px;padding:0 10px;cursor:pointer}.dxf-b span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dxf-b i{font-style:normal;color:var(--muted,#7a849c)}'
  + '.dxf-b:hover,.dxf-b[aria-expanded=true]{border-color:var(--brand,#4C3FE0)}.dxf-b.on span{font-weight:600}.dxf-b:focus-visible,.dxf-p :focus-visible{outline:2px solid var(--brand,#4C3FE0);outline-offset:1px}'
  + '.dxf-p{position:fixed;z-index:2900;min-width:220px;max-width:min(340px,calc(100vw - 16px));max-height:min(420px,calc(100vh - 16px));display:flex;flex-direction:column;gap:6px;background:var(--surface,#fff);color:var(--text,#16123F);border:1px solid var(--line,#e3e6ef);border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.18);padding:8px;font-size:13px}'
  + '.dxf-l{overflow:auto;min-height:0;display:flex;flex-direction:column}.dxf-l label{display:flex;align-items:center;gap:8px;padding:5px 6px;border-radius:6px;cursor:pointer}.dxf-l label:hover{background:var(--surface-2,#f1f2f8)}.dxf-l input{margin:0;flex:none;accent-color:var(--brand,#4C3FE0)}.dxf-l span{overflow-wrap:anywhere}'
  + '.dxf-s,.dxf-d input{font:inherit;font-size:13px;color:inherit;background:var(--surface,#fff);border:1px solid var(--line,#d9deea);border-radius:6px;padding:5px 8px;min-width:0}.dxf-d{display:flex;flex-wrap:wrap;gap:6px;align-items:flex-end;border-top:1px solid var(--line,#e3e6ef);padding-top:8px}.dxf-d label{flex:1 1 120px;display:flex;flex-direction:column;gap:2px;font-size:11.5px;color:var(--muted,#6b7590)}'
  + '.dxf-d button{font:inherit;font-weight:600;border:0;border-radius:6px;background:var(--brand,#4C3FE0);color:var(--surface,#fff);padding:6px 12px;cursor:pointer}.dxf-m{color:var(--muted,#7a849c);padding:6px}'
  + '.dxt{display:flex;gap:2px;overflow-x:auto;border-bottom:1px solid var(--line,#e3e6ef);margin:0 0 12px;scrollbar-width:thin}.dxt[hidden]{display:none}.dxt button{flex:none;font:inherit;font-size:calc(1em*var(--dx-size,1));font-weight:600;color:var(--muted,#6b7590);background:none;border:0;border-bottom:2px solid transparent;padding:9px 14px;cursor:pointer;white-space:nowrap}.dxt button:hover{color:var(--text,#16123F)}.dxt button[aria-selected=true]{color:var(--brand,#4C3FE0);border-bottom-color:var(--brand,#4C3FE0)}.dxt button:focus-visible{outline:2px solid var(--brand,#4C3FE0);outline-offset:-3px}'
  + '@media (max-width:640px){.dxf-b{height:40px}.dxf-l label{padding:9px 6px}.dxf-s,.dxf-d input{font-size:16px}.dxt button{padding:12px 14px}}@media print{.dxf-b i{display:none}.dxt button:not([aria-selected=true]){display:none}}';

export = { MAX_PAGES, BACK, choice, clean, pages, pageOf, together, back, first, colOn, toFilter, reach, split, wide, dates, without, tabs, usable, twin, said, same, periods, button, panel, sorted, CSS };
