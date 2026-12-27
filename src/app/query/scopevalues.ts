/* query/scopevalues.js — a filter value is data too. An analysis that filters on «Store 07» tells a reader who may not see that
 * store that it exists. Before a saved analysis (analyses.js) leaves the server, the values of the row-level-security column
 * that lie outside the reader's scope are taken out: from its filters, its groups and the texts its formulas compare with.
 *
 *   strip(state, { model, column, scope }) → { state, removed }     state: a view (viz/view.js); scope: the values this person sees
 *   calc(c, …) → { calc, removed }                                  one calculated field ({ expr, def })
 *
 * A filter that keeps nothing keeps a value nobody has, so the chart is empty instead of showing other rows.
 * Not covered: a name somebody typed (of a view, a group), and a number compared with the column inside a formula. */
import type { Dict } from '../types/core.js';
import E = require('./engine.js');
import S = require('./sql.js');
import { same } from '../lib/samevalue.js';
const GONE = '(outside your scope)';

function calc(c: Dict, o: Dict, locals?: any) {
  const allowed = new Set<any>(o.scope.map(same)), col = String(o.column).toLowerCase(), def = c.def, out = Object.assign({}, c);
  const field = S.modelCols(o.model).get(col), names = [col, field && String(field.label).toLowerCase()];
  let removed = 0;
  if (def && def.kind === 'group') {
    if (!names.includes(String(def.col).toLowerCase())) return { calc: c, removed: 0 };
    let k = 0;
    const cut = (vs: any[]) => vs.filter((v: any) => allowed.has(same(v)) || (removed++, false));
    out.def = Object.assign({}, def, { groups: def.groups.map((g: Dict) => { const vs = cut(g.values); return Object.assign({}, g, { values: vs.length ? vs : [k++ ? `${GONE.slice(0, -1)} ${k})` : GONE] }); }) });
    if (Array.isArray(def.rest)) out.def.rest = cut(def.rest);
    if (!removed) return { calc: c, removed: 0 };
    out.expr = E.defExpr(out.def);
    return { calc: out, removed };
  }
  const text = String(c.expr || ''), bad = new Set<any>(), bare = (n: Dict) => { while (n && n.t === 'calc') n = n.ast; return n; };
  const isIt = (n: Dict) => { n = bare(n); return !!n && n.t === 'col' && String(n.col).toLowerCase() === col; }, look = (n: Dict) => { n = bare(n); if (n && n.t === 'str' && !allowed.has(same(n.v))) bad.add(n.v); };
  const walk = (n: Dict) => {
    if (n.t === 'cmp') { if (isIt(n.a)) look(n.b); if (isIt(n.b)) look(n.a); }
    if (n.t === 'in' && isIt(n.a)) n.list.forEach(look);
    E.kids(n as any).forEach(walk);
  };
  try { walk(E.parse(text, S.resolver(o.model, locals || []), { rows: true })); }
  // A formula that no longer reads (a field was removed): every text in it, when it names the column.
  catch { if (names.some((n) => n && text.toLowerCase().includes('[' + n + ']'))) (text.match(/"(?:[^"]|"")*"|'(?:[^']|'')*'/g) || []).forEach((q) => { const v = q.slice(1, -1).split(q[0] + q[0]).join(q[0]); if (!allowed.has(same(v))) bad.add(v); }); }
  if (!bad.size) return { calc: c, removed: 0 };
  out.expr = text.replace(/\[[^\]]*\]|"(?:[^"]|"")*"|'(?:[^']|'')*'/g, (q) => {
    if (q[0] === '[' || !bad.has(q.slice(1, -1).split(q[0] + q[0]).join(q[0]))) return q;
    return q[0] + GONE + q[0];
  });
  return { calc: out, removed: bad.size };
}

function strip(state: any, o: Dict) {
  if (!o.column || !o.scope || !state) return { state, removed: 0 };
  const allowed = new Set<any>(o.scope.map(same)), key = 'c:' + o.column, out = JSON.parse(JSON.stringify(state));
  let removed = 0;
  Object.keys(out.sh || {}).forEach((shelf) => (Array.isArray(out.sh[shelf]) ? out.sh[shelf] : []).forEach((p) => {
    if (!p || String(p.f).toLowerCase() !== key.toLowerCase()) return;
    if (Array.isArray(p.vals)) {
      const kept = p.vals.filter((v: string | null) => v === null || v === '' || v === '(empty)' || allowed.has(same(v)));
      removed += p.vals.length - kept.length;
      if (kept.length !== p.vals.length) p.vals = kept.length || p.mode === 'out' ? kept : [GONE];
    }
    if (p.contains && !o.scope.some((v: any) => same(v).toLowerCase().includes(same(p.contains).toLowerCase()))) { p.contains = GONE; removed++; }
  }));
  const locals = Array.isArray(out.locals) ? out.locals : [];
  out.locals = locals.map((c: any) => { const r = calc(c, o, locals); removed += r.removed; return r.calc; });
  return { state: out, removed };
}
export { strip, calc, GONE };
