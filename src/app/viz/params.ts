/* viz/params.ts — parameters: numbers a reader moves to ask «what if».
 *
 * A parameter is a local calculated field that is a number, with a range: { name: 'Price change', expr: '0.05', format: 'pct', param:
 * { min, max, step, start } }. Formulas use it by name: SUM([Revenue]) * (1 + [Price change]). It travels with the view like every
 * other local field: into links, analyses, dashboards and reports.
 *
 * Moving it must not ask the source again each time. In the formula above only SUM([Revenue]) comes from the source; the rest is
 * arithmetic on the answer. split() asks for those totals and does the arithmetic here:
 *   split(F, spec) → { ask: what to send, needs: does the answer itself depend on a parameter?, finish(rows) → the rows of spec }
 * It does when a parameter works inside single rows — IF [Revenue] > [Limit] … —: then there is a question per value.
 *
 * Browser: window.DixiParams (needs window.DixiQuery and window.DixiViz). Node: require('./viz/params.js'). */
import type { AnswerRow, Ast, Calc, Fields, Measure, Named, ParamDef, Spec, ViewState } from '../types/view.js';
import type { Dict } from '../types/core.js';
import Q = require('../query/engine.js');
import V = require('./viz.js');
import W = require('./view.js');
var esc = V.esc, MOST_STEPS = 10000;

/* ── the numbers ────────────────────────────────────────────────────────────────────────────── */
function of(S: { locals?: Calc[] }): Calc[] { return (S.locals || []).filter(function (c) { return c.param; }); }
function value(c: { expr: string }) { return Number(c.expr); }
/** As a formula reads it: no exponent, no rounding noise of 0.1 + 0.2. */
function text(v: number) { var t = v.toFixed(8).replace(/\.?0+$/, ''); return t === '-0' ? '0' : t; }
function steps(d: ParamDef) { return Math.max(1, Math.round((d.max - d.min) / d.step)); }
/** Keep a value in the range; a typed one may lie between two steps. */
function clamp(d: ParamDef, v: number) { return Math.min(d.max, Math.max(d.min, v)); }
/** What is wrong with a definition, in words; '' = nothing. */
function check(d: ParamDef): string {
  if (![d.min, d.max, d.step, d.start].every(function (x) { return typeof x === 'number' && isFinite(x) && Math.abs(x) < 1e12; })) return 'Enter a number in every box.';
  if (d.min >= d.max) return 'The lowest value must be below the highest value.';
  if (!(d.step > 0) || d.step > d.max - d.min) return 'The step must be above 0 and fit into the range.';
  if (steps(d) > MOST_STEPS) return 'The step is too small for this range: at most 10,000 steps.';
  if (d.start < d.min || d.start > d.max) return 'The start value must lie in the range.';
  return '';
}
/** The parameters a view depends on: in its measures, groups, filters, and the formulas those use. */
function used(F: Fields, S: ViewState): Calc[] {
  var all = of(S), seen: Dict<number> = {}, res = W.resolver(F); if (!all.length) return [];
  var walk = function (n: Ast): void { if (n.t === 'num') { if (n.p) seen[n.p] = 1; return; } Q.kids(n).concat(n.t === 'in' ? n.list : []).forEach(walk); };
  W.pills(S).concat(S.sh.filters).forEach(function (p) { [p.f, p.top && p.top.by].forEach(function (k) { var f = k && F[k]; if (f && f.expr !== undefined) try { walk(Q.parse(f.expr, res, { rows: true })); } catch (e) { /* the chart says it */ } }); });
  return all.filter(function (c) { return seen[c.name]; });
}
/** For a picture of a chart: the values it was drawn with. */
function texts(list: Calc[]) { return list.map(function (c) { return V.own(c.name) + ' = ' + V.fmt(value(c), c.format); }); }

/* ── one question for many values ───────────────────────────────────────────────────────────── */
function split(F: Fields, spec: Spec): { ask: Spec; needs: boolean; finish: (rows: any) => any } {
  if (!(spec.calcs || []).some(function (c) { return c.param; })) return { ask: spec, needs: false, finish: function (rows) { return rows; } };
  // The fields of the view, and what else the question brings: a group of another chart that was clicked.
  var own = W.resolver(F), res = function (name: string): Named | null {
    var r = own(name); if (r) return r;
    var c = spec.calcs!.filter(function (x) { return x.name.toLowerCase() === String(name).toLowerCase(); })[0]; if (!c) return null;
    var ast = Q.parse(c.expr, res, { rows: true }); return { kind: 'calc', name: c.name, ast: c.param ? Q.param(ast, c.name) : ast };
  };
  var named = function (name: any) { try { return res(name); } catch (e) { return null; } };
  var treeOf = function (m: Measure): Ast | null {
    var r = m.calc !== undefined ? named(m.calc) : m.col ? named(m.col) : null;
    if (m.expr !== undefined) try { return Q.parse(m.expr, res, { rows: true }); } catch (e) { return null; }
    return !r || r.kind !== 'calc' ? null : m.calc !== undefined ? r.ast : { t: 'agg', fn: m.fn || 'sum', row: r.ast };
  };
  var out: Measure[] = [], put = function (m: Measure) { var k = JSON.stringify(m); for (var i = 0; i < out.length; i++) if (JSON.stringify(out[i]) === k) return i; out.push(m); return out.length - 1; };
  var needs = false;
  // Every measure: the place of its value in the answer, or the formula on the values it is made of.
  var how = (spec.measures || []).map(function (m): number | Ast {
    var t = treeOf(m); if (!t || !Q.usesParam(t)) return put(m);
    if (m.cmp || m.over || Q.usesParam(t, true)) { needs = true; return put(m); }
    return Q.mapTotals(t, function (n) { return { t: 'col', col: String(put(n.row || n.each ? { expr: Q.unparse(n) } : n.col ? { col: n.col, fn: n.fn } : { fn: 'count' })), type: 'number' }; });
  });
  if (!out.length && how.length) put({ fn: 'count' });                                     // only parameters: there is still a question
  var per = function (name: any) { var r = named(name); return !!r && r.kind === 'calc' && Q.usesParam(r.ast); };
  (spec.dims || []).forEach(function (d) { if (per(d.col)) needs = true; });
  (spec.filters || []).forEach(function (f) { if (per(f.col)) needs = true; if (f.by) { var t = treeOf(f.by); if (t && Q.usesParam(t)) needs = true; } });
  // A limit on a total that depends on a parameter is applied here, the others at the source.
  var there: any[] = [], here: any[] = []; (spec.having || []).forEach(function (h) { var x = how[h.m]; if (typeof x === 'number') there.push(Object.assign({}, h, { m: x })); else here.push(h); });
  // What a cohort brings after its measures (the ends of the data) stays where it is.
  // Asked once: the question must not carry the value, or every value would be a new question.
  var calcs = needs ? spec.calcs : spec.calcs!.map(function (c) { return c.param ? Object.assign({}, c, { expr: '0' }) : c; });
  var nd = (spec.dims || []).length;
  return { ask: Object.assign({}, spec, { measures: out, having: there, calcs: calcs }), needs: needs, finish: function (rows: any) {
    var made: any = (rows || []).map(function (r: AnswerRow) {
      var parts: Dict = {}; out.forEach(function (m, i) { var v = r[nd + i]; parts[i] = v === null || v === undefined || v === '' ? null : Number(v); });
      return r.slice(0, nd).concat(how.map(function (x) { return typeof x === 'number' ? r[nd + x] : Q.rowValue(x, parts); }), spec.cohort ? r.slice(nd + out.length) : []);
    }).filter(function (r: AnswerRow) { return here.every(function (h) { var v = r[nd + h.m]; return v !== null && v !== undefined && !(h.min != null && v < h.min) && !(h.max != null && v > h.max); }); });
    made.look = rows && rows.look; made.note = rows && rows.note; return made;
  } };
}

/* ── the controls ───────────────────────────────────────────────────────────────────────────── */
function scale(c: Calc) { return c.format === 'pct' ? 100 : 1; }
/** What the box shows: percent as people write it, 5 and not 0.05. */
function boxed(c: Calc, v?: number) { return text((v === undefined ? value(c) : v) * scale(c)); }
/** One line of sliders. more(c) = what the page adds to each (a menu). */
function bar(list: Calc[], more?: (c: Calc) => string) {
  return list.map(function (c) {
    var d: ParamDef = c.param, v = value(c), n = V.own(c.name);
    return '<div class="dxp" data-dxp="' + esc(c.name) + '" role="group" aria-label="' + esc(n) + '"><span class="dxp-n">' + esc(n) + '</span>'
      + '<input type="range" min="0" max="' + steps(d) + '" step="1" value="' + Math.round((v - d.min) / d.step) + '" aria-label="' + esc(n) + '" aria-valuetext="' + esc(V.fmt(v, c.format)) + '">'
      + '<span class="dxp-b"><input type="number" step="any" value="' + boxed(c) + '" min="' + boxed(c, d.min) + '" max="' + boxed(c, d.max) + '" aria-label="' + esc(V.part('Value of ' + n)) + '">' + (c.format === 'pct' ? '%' : '') + '</span>'
      + '<button type="button" class="dxp-r" title="Back to the start value" aria-label="Back to the start value"' + (v === d.start ? ' disabled' : '') + '>↺</button>' + (more ? more(c) : '') + '</div>';
  }).join('');
}
/** Listen to a line of sliders. find(name) → the parameter; moved(c, v, done): done = the hand is off it. */
function wire(el: any, find: (name: string) => Calc | undefined, moved: (c: Calc, v: number, done: boolean) => void) {
  if (el._dxp) return; el._dxp = 1;
  var at = function (e: any) { var box = e.target.closest && e.target.closest('[data-dxp]'), c = box && find(box.getAttribute('data-dxp')); return c ? { box: box, c: c } : null; };
  var tell = function (x: any, v: number, done: boolean, from: any) {
    var d: ParamDef = x.c.param; v = Number(text(clamp(d, v)));
    var r = x.box.querySelector('[type=range]'), b = x.box.querySelector('[type=number]');
    if (from !== r) r.value = String(Math.round((v - d.min) / d.step)); if (from !== b || done) b.value = boxed(x.c, v);
    r.setAttribute('aria-valuetext', V.fmt(v, x.c.format)); x.box.querySelector('.dxp-r').disabled = v === d.start;
    moved(x.c, v, done);
  };
  var on = function (done: boolean) {
    return function (e: any) {
      var x = at(e); if (!x) return; var d: ParamDef = x.c.param, i = e.target;
      if (i.type === 'range') return tell(x, Number(i.value) >= steps(d) ? d.max : d.min + Number(i.value) * d.step, done, i);
      if (i.type !== 'number') return;
      if (i.value === '' || !isFinite(Number(i.value))) { if (done) tell(x, value(x.c), true, null); return; }
      var v = Number(i.value) / scale(x.c); if (!done && v !== clamp(d, v)) return;                  // still typing: «1» on the way to «15»
      tell(x, v, done, i);
    };
  };
  el.addEventListener('input', on(false)); el.addEventListener('change', on(true));
  el.addEventListener('click', function (e: any) { var b = e.target.closest && e.target.closest('.dxp-r'), x = b && at(e); if (x) tell(x, x.c.param.start, true, null); });
}
var CSS = '.dxp-bar{display:flex;flex-wrap:wrap;gap:6px 22px;align-items:center}.dxp-bar[hidden]{display:none}.dxp{display:flex;align-items:center;gap:8px;min-width:0;font-size:12.5px}'
  + '.dxp-n{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:220px}.dxp input[type=range]{width:150px;accent-color:var(--brand,#4C3FE0);cursor:pointer;margin:0}'
  + '.dxp-b{display:inline-flex;align-items:center;gap:3px;color:var(--muted,#6b7590)}.dxp-b input{width:74px;font:inherit;color:var(--text,#16123F);background:var(--surface,#fff);border:1px solid var(--line,#e3e6ef);border-radius:6px;padding:3px 6px;text-align:right}'
  + '.dxp-r{font:inherit;border:0;background:none;color:var(--brand,#4C3FE0);cursor:pointer;padding:2px 4px;border-radius:5px}.dxp-r:disabled{opacity:.25;cursor:default}'
  + '@media (max-width:600px){.dxp{width:100%}.dxp input[type=range]{flex:1;min-width:60px;height:28px}.dxp-n{max-width:38%}.dxp-b input{font-size:16px}}@media print{.dxp input[type=range],.dxp-r{display:none}}';

export = { of, value, text, clamp, steps, check, used, texts, split, bar, wire, boxed, scale, CSS };
