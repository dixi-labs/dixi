// reportmodel.js — what the numbers of a report mean: the «model» block of spec.json (the report data model design notes, D2, D4).
//
// The author (or their AI) writes the block; Dixi never calls an AI. Dixi checks the block, lays it next to what the SQL
// really does (query/lineage.js) and says where the two differ. The SQL wins: it is what runs.
//
//   "model": {
//     "scope": ["Completed orders only"],
//     "columns": { "orders": { "label": "Orders", "desc": "…", "use": "filter" | "breakdown", "notAcross": ["category"], "source": "…" } },
//     "metrics": [{ "id": "avg_basket", "name": "Average basket", "formula": "SUM([revenue]) / SUM([orders])", "format": "money",
//                   "good": "up", "compare": "same month last year", "desc": "Revenue per order", "owner": "…", "metric": "net_revenue@3" }],
//     "datasets": { "stores": { "grain": ["store"] } },
//     "tables": [{ "name": "sales.fact_sales", "role": "fact", "grain": "one row per order line" }],
//     "visuals": { "k-bsk": ["avg_basket"], "tbl": { "title": "Stores", "query": "stores", "metrics": ["revenue"] } },
//     "reconcile": [{ "metric": "revenue", "datasets": ["trend", "stores"], "where": { "month": "@latest" }, "tolerance": 0.5 }]
//   }
//
// Only `template` touches files. Used by server.js (checkPackage, the page), sources.js (the Data tab), mcp.js.
'use strict';
const fs = require('fs');
const path = require('path');
const M = require('./query/metric.js');
const RP = require('./reportpage.js');            // a declared page says itself which chart shows which metric

const MAX_BYTES = 65536, MAX_METRICS = 100;
const ID = /^[a-z][a-z0-9_]{0,39}$/;
const TOP = ['tables', 'datasets', 'scope', 'columns', 'metrics', 'visuals', 'reconcile'];
const FORMATS = ['number', 'money', 'pct'];
const REF = /^(?:[a-z][a-z0-9_]{0,29}\.)?[a-z][a-z0-9_]{0,39}(?:@\d{1,4})?$/;       // net_revenue@3 · marketing.cac@1 (metrics.js)
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const low = (s) => String(s).toLowerCase();
const has = (spec) => isObj(spec && spec.model);

/** Check the block of a package. → error text (the package is refused) or null. `html` = the builder page, when there is one. */
function check(spec, html) {
  const m = spec && spec.model;
  if (m === undefined) return null;
  const E = (t) => `spec.json "model": ${t}`;
  if (!isObj(m)) return E('must be an object.');
  if (Buffer.byteLength(JSON.stringify(m)) > MAX_BYTES) return E('exceeds 64 KB.');
  const extra = Object.keys(m).find((k) => !TOP.includes(k));
  if (extra) return E(`"${extra.slice(0, 40)}" is not one of ${TOP.join(', ')}.`);
  const text = (o, where, ks) => { for (const k of Object.keys(ks)) if (o[k] !== undefined && !(typeof o[k] === 'string' && o[k].length <= ks[k])) return E(`${where}: "${k}" must be text of at most ${ks[k]} characters.`); return null; };
  const only = (o, where, ks) => { const k = Object.keys(o).find((x) => !ks.includes(x)); return k ? E(`${where}: "${k.slice(0, 40)}" is not one of ${ks.join(', ')}.`) : null; };
  const names = (a) => Array.isArray(a) && a.length <= 20 && a.every((x) => typeof x === 'string' && x && x.length <= 80);
  const labels = (spec.queries || []).map((q) => q && q.label);
  let e;

  if (m.scope !== undefined && !(Array.isArray(m.scope) && m.scope.length <= 10 && m.scope.every((x) => typeof x === 'string' && x.trim() && x.length <= 200))) return E('"scope" must be a list of at most 10 short sentences, e.g. ["Completed orders only"].');
  if (m.tables !== undefined) {
    if (!Array.isArray(m.tables) || m.tables.length > 40) return E('"tables" must be a list of at most 40 tables.');
    for (const t of m.tables) {
      if (!isObj(t) || typeof t.name !== 'string' || !t.name || t.name.length > 200) return E('every entry of "tables" requires a "name".');
      if ((e = only(t, `table "${t.name}"`, ['name', 'role', 'grain']) || text(t, `table "${t.name}"`, { grain: 200 }))) return e;
      if (t.role !== undefined && !['fact', 'dimension'].includes(t.role)) return E(`table "${t.name}": "role" must be "fact" or "dimension".`);
    }
  }
  if (m.datasets !== undefined) {
    if (!isObj(m.datasets)) return E('"datasets" must have the form { "<query label>": { "grain": ["month", "region"] } }.');
    for (const k of Object.keys(m.datasets)) {
      if (!labels.includes(k)) return E(`"datasets": there is no query "${k.slice(0, 40)}".`);
      const d = m.datasets[k];
      if (!isObj(d) || !names(d.grain) || !d.grain.length) return E(`"datasets" "${k}" requires "grain": the columns that identify a unique row.`);
      if ((e = only(d, `dataset "${k}"`, ['grain']))) return e;
    }
  }
  if (m.columns !== undefined) {
    if (!isObj(m.columns) || Object.keys(m.columns).length > 300) return E('"columns" must have the form { "revenue": { "label": "Revenue" } }.');
    for (const k of Object.keys(m.columns)) {
      const c = m.columns[k];
      if (!isObj(c) || k.length > 100) return E(`column "${k.slice(0, 40)}" must be an object.`);
      if ((e = only(c, `column "${k}"`, ['label', 'desc', 'use', 'source', 'notAcross']) || text(c, `column "${k}"`, { label: 80, desc: 300, source: 400 }))) return e;
      if (c.use !== undefined && !['filter', 'breakdown'].includes(c.use)) return E(`column "${k}": "use" must be "filter" or "breakdown".`);
      if (c.notAcross !== undefined && !names(c.notAcross)) return E(`column "${k}": "notAcross" must be a list of column names.`);
    }
  }
  const ids = new Set();
  if (m.metrics !== undefined) {
    if (!Array.isArray(m.metrics) || m.metrics.length > MAX_METRICS) return E(`"metrics" must be a list of at most ${MAX_METRICS} metrics.`);
    for (const x of m.metrics) {
      if (!isObj(x) || !ID.test(String(x.id || ''))) return E('every entry of "metrics" requires an "id" with only lowercase letters, digits and _, e.g. avg_basket.');
      if (ids.has(x.id)) return E(`two metrics have the id "${x.id}".`);
      ids.add(x.id);
      if ((e = only(x, `"${x.id}"`, ['id', 'name', 'formula', 'format', 'good', 'compare', 'desc', 'owner', 'metric', 'differs'])
        || text(x, `"${x.id}"`, { name: 80, formula: 2000, compare: 120, desc: 400, owner: 120, differs: 300 }))) return e;
      if (!x.name || !x.formula) return E(`"${x.id}" requires a "name" and a "formula".`);
      if (x.format !== undefined && !FORMATS.includes(x.format)) return E(`"${x.id}": "format" must be one of ${FORMATS.join(', ')}.`);
      if (x.good !== undefined && !['up', 'down'].includes(x.good)) return E(`"${x.id}": "good" must be "up" or "down".`);
      if (x.metric !== undefined && !REF.test(String(x.metric))) return E(`"${x.id}": "metric" must reference a catalog metric, e.g. "net_revenue@3" or "marketing.cac@1".`);
    }
    const c = M.compile(m.metrics, m.columns);
    for (const id of c.ids) { try { c.ast(id); } catch (x) { return E(`"${id}": ${x.message}`); } }
  }
  if (m.visuals !== undefined) {
    if (!isObj(m.visuals) || Object.keys(m.visuals).length > 100) return E('"visuals" must have the form { "<chart id>": ["<metric id>"] }.');
    for (const k of Object.keys(m.visuals)) {
      const v = Array.isArray(m.visuals[k]) ? { metrics: m.visuals[k] } : m.visuals[k];
      if (!isObj(v) || !Array.isArray(v.metrics) || k.length > 80) return E(`chart "${k.slice(0, 40)}" requires a list of metric ids.`);
      if ((e = only(v, `chart "${k}"`, ['title', 'query', 'metrics']) || text(v, `chart "${k}"`, { title: 120 }))) return e;
      const no = v.metrics.find((x) => !ids.has(x)), nq = [].concat(v.query === undefined ? [] : v.query).find((q) => !labels.includes(q));
      if (no !== undefined) return E(`chart "${k}" shows "${String(no).slice(0, 40)}", which is not in "metrics".`);
      if (nq !== undefined) return E(`chart "${k}": there is no query "${String(nq).slice(0, 40)}".`);
    }
  }
  if (m.reconcile !== undefined) {
    if (!Array.isArray(m.reconcile) || m.reconcile.length > 20) return E('"reconcile" must be a list of at most 20 comparisons.');
    for (const r of m.reconcile) {
      if (!isObj(r) || !ids.has(r.metric)) return E('every entry of "reconcile" must reference a "metric" of this report.');
      if ((e = only(r, `reconcile "${r.metric}"`, ['metric', 'datasets', 'where', 'tolerance']))) return e;
      if (!Array.isArray(r.datasets) || r.datasets.length < 2 || r.datasets.length > 5 || r.datasets.some((d) => !labels.includes(d))) return E(`reconcile "${r.metric}": "datasets" must contain 2 to 5 query labels that return the same total.`);
      if (r.where !== undefined && (!isObj(r.where) || Object.keys(r.where).length > 5)) return E(`reconcile "${r.metric}": "where" must have the form { "month": "@latest" }.`);
      if (r.tolerance !== undefined && !(typeof r.tolerance === 'number' && r.tolerance >= 0 && r.tolerance <= 100)) return E(`reconcile "${r.metric}": "tolerance" must be a percentage from 0 to 100, e.g. 0.5.`);
    }
  }
  // Numbers the page asks for by name must exist (the two ways a page can name one).
  if (html) {
    const want = [...String(html).matchAll(/data-dixi-info\s*=\s*\\?["']([a-z][a-z0-9_]{0,39})\\?["']|Dixi\.(?:metric|define)\(\s*["']([a-z][a-z0-9_]{0,39})["']/g)].map((x) => x[1] || x[2]).find((x) => !ids.has(x));
    if (want) return `The page references the metric "${want}", which is not in spec.json "model.metrics".`;
  }
  return null;
}

/** How to write the block: one text for AI assistants, in the MCP guide and in the briefs people copy. */
const GUIDE = `spec.json "model" — what the numbers mean. Dixi shows it behind every ⓘ and in the Data tab, checks it against the SQL, and
calculates with it. Write it for every report:
  "model": {
    "scope": ["Completed orders only"],                       what the WHERE keeps, in plain words
    "columns": {                                              columns of the query results
      "region":  { "label": "Region", "desc": "Sales region of the store", "use": "filter" },
      "month":   { "label": "Month", "use": "breakdown" },
      "revenue": { "label": "Revenue", "desc": "Net of returns, before VAT" },
      "orders":  { "label": "Orders", "notAcross": ["category"] } },
    "metrics": [ { "id": "avg_basket", "name": "Average basket", "formula": "SUM([revenue]) / SUM([orders])", "format": "money",
                   "good": "up", "compare": "same month last year", "desc": "Revenue per order" } ],
    "visuals": { "<chart id in the page>": ["avg_basket"], "tbl": { "title": "Stores", "query": "stores", "metrics": ["avg_basket"] } },
    "reconcile": [ { "metric": "revenue", "datasets": ["trend", "stores"], "where": { "month": "@latest" }, "tolerance": 0.5 } ] }
- formula: SUM AVG MIN MAX COUNT COUNTD ABS ROUND, + - * / and [column]. [another number] stands alone, without SUM. format: number | money | pct (the formula gives a fraction, 0.123; the page writes 12.3 %: never * 100 in the formula).
- A COUNT(DISTINCT …) column needs "notAcross": the columns it must not be added over (an order with two categories is in two rows).
- Never return an average or a ratio from SQL: return its parts and divide in the formula.
- "reconcile": two queries that must give the same total. Dixi compares them at every refresh.
- In the page, write each formula once: Dixi.metric("avg_basket", rows) calculates it on the rows left after filtering (null when it
  cannot). ⓘ: <span data-dixi-info="avg_basket"></span>. End of the page: <div data-dixi="about"></div>. Dixi fills both and puts
  Dixi.metric in the page: do not define it, and call it only after ingestInlineGz was called.
- Tables and joins are read from the SQL: do not list them. Say only what you know; ask the person about the rest.`;
/** The same for a report whose page is declared (reportpage.js): Dixi knows which chart shows what and calculates by itself. */
const GUIDE_DECLARED = GUIDE.split('\n').filter((l) => !/^\s+"visuals"|^- In the page, write each formula|^\s+cannot\)\. ⓘ:|^\s+Dixi\.metric in the page/.test(l)).join('\n');

// ── the part that travels inside the page ───────────────────────────────────────────────────────
/** What any reader of the file may see: meaning, formula, what is counted. Never a table, a connection, SQL or an owner's name. */
function forPage(spec, html) {
  if (!has(spec) || !(spec.model.metrics || []).length) return null;
  const m = spec.model, cols = m.columns || {}, lab = (c) => (cols[c] && cols[c].label) || c;
  const comp = M.compile(m.metrics, cols), vs = visuals(spec, html);
  const columns = {};
  Object.keys(cols).forEach((c) => { columns[c] = {}; if (cols[c].label) columns[c].label = cols[c].label; if (cols[c].desc) columns[c].desc = cols[c].desc; });
  return { scope: m.scope || [], columns,
    metrics: m.metrics.map((x) => {
      const not = notAcross(comp, x.id, cols).map(lab);
      const o = { id: x.id, name: x.name, formula: x.formula, shownIn: vs.filter((v) => v.metrics.includes(x.id)).map((v) => v.title) };
      ['desc', 'format', 'good', 'compare'].forEach((k) => { if (x[k]) o[k] = x[k]; });
      if (not.length) o.notAcross = not;
      return o;
    }) };
}
/** The builder page with the numbers' definitions, the formula engine and the ⓘ baked in, written into `dir` (the page itself when there is nothing to bake). */
function template(spec, file, dir) {
  const html = fs.readFileSync(file, 'utf8'), m = forPage(spec, html), at = html.indexOf('</head>');
  if (!m || at < 0) return file;
  const js = (...p) => `<script>\n${fs.readFileSync(path.join(__dirname, ...p), 'utf8').replace(/<\/(script|head|body)/gi, '<\\/$1')}\n</script>\n`;
  const out = path.join(dir, path.basename(file));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(out, html.slice(0, at) + `<script type="application/json" id="dixi-model">${JSON.stringify(m).replace(/</g, '\\u003c')}</script>\n`
    + js('query', 'engine.js') + js('query', 'metric.js') + js('page-model.client.js') + html.slice(at));
  return out;
}
function notAcross(comp, id, cols) {
  const out = [];
  comp.columns(id).forEach((c) => ((cols[c] && cols[c].notAcross) || []).forEach((x) => { if (!out.includes(x)) out.push(x); }));
  return out;
}
/** id → title of the charts of a page: { id: 'k-bsk', …, title: 'Average basket' } in any order inside one pair of braces. */
function titles(html) {
  const out = {}, str = `(?:'((?:\\\\[\\s\\S]|[^'\\\\\\n])*)'|"((?:\\\\[\\s\\S]|[^"\\\\\\n])*)")`;
  for (const m of String(html || '').matchAll(new RegExp(`\\{[^{}]{0,40}\\bid["']?\\s*:\\s*["']([\\w-]{1,80})["'][^{}]{0,400}?\\btitle["']?\\s*:\\s*${str}`, 'g'))) {
    if (!(m[1] in out)) out[m[1]] = String(m[2] !== undefined ? m[2] : m[3]).replace(/\\(['"\\])/g, '$1').slice(0, 160);
  }
  return out;
}
function visuals(spec, html) {
  const t = titles(html), vs = RP.has(spec) ? RP.visuals(spec) : (spec.model && spec.model.visuals) || {};
  return Object.keys(vs).map((id) => {
    const v = Array.isArray(vs[id]) ? { metrics: vs[id] } : vs[id];
    return { id, title: v.title || t[id] || id, metrics: v.metrics, queries: v.query === undefined ? null : [].concat(v.query) };
  });
}

// ── the block next to the SQL ───────────────────────────────────────────────────────────────────
const tail = (n) => low(n).split('.').pop();
const sameTable = (a, b) => { const x = low(a).replace(/[`"[\]]/g, '').split('.'), y = low(b).split('.'), n = Math.min(x.length, y.length); return x.slice(-n).join('.') === y.slice(-n).join('.'); };
/**
 * queries: [{ label, read: lineage.read() | null, columns: [names measured in the data] }]
 * → { described, scope, metrics, breakdowns, visuals, warnings: [{ text, metric?, query? }] }
 */
function view(spec, queries, html) {
  if (!has(spec)) return { described: false, scope: [], labels: {}, metrics: [], breakdowns: [], visuals: [], warnings: [] };
  const m = spec.model, cols = m.columns || {}, lab = (c) => (cols[c] && cols[c].label) || c;
  const comp = M.compile(m.metrics || [], cols), warnings = [], warn = (text, o) => warnings.push(Object.assign({ text }, o));
  // the columns each query gives: measured in the data, else as the SQL names them; null = not known
  const Qs = queries.map((q) => {
    const outs = q.read && q.read.ok ? q.read.outputs : [];
    const cs = q.columns && q.columns.length ? q.columns : q.read && q.read.ok && !q.read.star && outs.length ? outs.map((c) => c.name) : null;
    return { label: q.label, read: q.read && q.read.ok ? q.read : null, cols: cs && cs.map(low), out: new Map(outs.map((c) => [low(c.name), c])) };
  });
  const known = Qs.every((q) => q.cols), byLabel = (l) => Qs.find((q) => q.label === l);
  const grainOf = (q) => ((m.datasets || {})[q.label] || {}).grain || (q.read && q.read.grain) || null;
  const holding = (cs) => Qs.filter((q) => q.cols && cs.every((c) => q.cols.includes(low(c))));

  const vs = visuals(spec, html).map((/** @type {any} */ v) => {
    if (!v.queries) { const qs = holding([...new Set(v.metrics.flatMap((id) => comp.columns(id)))]); v.queries = qs.length === 1 ? [qs[0].label] : []; v.unsure = qs.length > 1; }
    return v;
  });
  // A report drawn from a dashboard uses the same formula engine (dash-report.js), without naming each number.
  const shared = !!(spec.source && spec.source.dashboard) && /DixiGrain/.test(String(html || '')), calls = /\bDixi\.metric\(/.test(String(html || ''));
  const metrics = (m.metrics || []).map((x) => {
    const cs = comp.columns(x.id), mine = vs.filter((v) => v.metrics.includes(x.id));
    const qs = [...new Set(mine.flatMap((v) => v.queries))], used = qs.length ? qs : holding(cs).map((q) => q.label);
    const missing = cs.filter((c) => !Qs.some((q) => q.cols && q.cols.includes(low(c))));
    if (known && missing.length) warn(`"${x.name}" uses ${missing.map((c) => `[${c}]`).join(', ')}, which no query returns.`, { metric: x.id });
    const source = cs.map((c) => {
      const seen = [...new Set(used.map(byLabel).filter(Boolean).map((q) => q.out.get(low(c))).filter(Boolean).map((o) => o.expr))];
      const d = cols[c] && cols[c].source;
      if (d && seen.length && !seen.some((e) => bare(e) === bare(d))) warn(`The model defines ${lab(c)} as ${d}; the SQL calculates ${seen.join(' and ')}.`, { metric: x.id });
      return seen.length ? { col: c, text: seen.join(' · '), from: 'sql' } : d ? { col: c, text: d, from: 'declared' } : null;
    }).filter(Boolean);
    for (const a of M.aggs(comp.ast(x.id))) {
      const not = (cols[a.col] && cols[a.col].notAcross) || null;
      for (const q of used.map(byLabel).filter(Boolean)) {
        const o = q.out.get(low(a.col)), g = grainOf(q);
        if (o && o.kind === 'ratio' && (a.fn === 'sum' || a.fn === 'avg')) warn(`"${x.name}" ${a.fn === 'sum' ? 'sums' : 'averages'} [${a.col}], which query "${q.label}" already returns as an average or a ratio. Return the numerator and the denominator, and divide them in the formula.`, { metric: x.id, query: q.label });
        if (a.fn !== 'sum' || !g) continue;
        const bad = (not || []).filter((c) => g.map(low).includes(low(c)));
        if (bad.length) warn(`"${x.name}" sums [${a.col}] in query "${q.label}", which also has one row per ${bad.map(lab).join(', ')}. ${lab(a.col)} is not additive across ${bad.map(lab).join(', ')}.`, { metric: x.id, query: q.label });
        else if (o && o.kind === 'distinct' && !not) warn(`[${a.col}] is a distinct count (COUNT DISTINCT) in query "${q.label}". Summing the rows may count the same item more than once. Specify the columns it is not additive across in "notAcross".`, { metric: x.id, query: q.label });
      }
    }
    return { id: x.id, name: x.name, formula: x.formula, desc: x.desc || '', compare: x.compare || '', format: x.format || 'number', good: x.good || '', owner: x.owner || '', metric: x.metric || '', differs: x.differs || '',
      notAcross: notAcross(comp, x.id, cols).map(lab), source, queries: used, visuals: mine.map((v) => v.title),
      calculated: RP.has(spec) || shared || calls && new RegExp(`["']${x.id}["']`).test(html) };
  });
  // what the SQL says against what the block says
  const allRead = Qs.length > 0 && Qs.every((q) => q.read), tables = Qs.flatMap((q) => (q.read ? q.read.tables : []));
  if (allRead) (m.tables || []).forEach((t) => { if (!tables.some((x) => sameTable(t.name, x.name))) warn(`The model lists the table ${t.name}, which no query reads.`); });
  Object.keys(m.datasets || {}).forEach((k) => {
    const q = byLabel(k), g = q && q.read && q.read.grain, d = m.datasets[k].grain;
    if (g && (g.length !== d.length || d.some((c) => !g.map(low).includes(low(c))))) warn(`The model defines query "${k}" as one row per ${d.join(', ')}; its SQL groups by ${g.join(', ')}.`, { query: k });
  });
  const keeps = [...new Set(Qs.flatMap((q) => (q.read ? q.read.filters.filter((f) => f.value).map((f) => f.text) : [])))];
  if (keeps.length && !(m.scope || []).length) warn(`The SQL filters rows (${keeps.slice(0, 3).join(' · ')}), but "scope" does not state this for readers.`);

  const shown = vs.filter((v) => v.metrics.length);
  const breakdowns = Object.keys(cols).filter((c) => cols[c].use).map((c) => {
    const sure = shown.filter((v) => v.queries.length), on = sure.filter((v) => v.queries.some((l) => { const q = byLabel(l); return q && q.cols && q.cols.includes(low(c)); }));
    return { col: c, name: lab(c), desc: cols[c].desc || '', use: cols[c].use, on: on.map((v) => v.title), off: sure.filter((v) => !on.includes(v)).map((v) => v.title), queries: Qs.filter((q) => q.cols && q.cols.includes(low(c))).map((q) => q.label) };
  });
  return { described: metrics.length > 0, scope: m.scope || [], labels: Object.fromEntries(Object.keys(cols).filter((c) => cols[c].label).map((c) => [c, cols[c].label])), metrics, breakdowns, visuals: vs.map((v) => ({ id: v.id, title: v.title, metrics: v.metrics, queries: v.queries })), warnings };
}
const squash = (s) => low(s).replace(/[`"[\]\s]/g, '');
const bare = (s) => squash(s).replace(/(?:[a-z_][\w-]*\.)+(?=[a-z_])/g, '');        // without the names of tables

// ── what changed between two versions ───────────────────────────────────────────────────────────
/** a, b: { spec, queries: [{ label, text, read }] } → [{ kind, name, from?, to?, text? }] — what a reader of the numbers should know. */
function diff(a, b) {
  const out = [], mm = (s) => new Map(((s.spec.model || {}).metrics || []).map((x) => [x.id, x])), qm = (s) => new Map(s.queries.map((q) => [q.label, q]));
  const A = mm(a), B = mm(b), qa = qm(a), qb = qm(b);
  B.forEach((x, id) => {
    const o = A.get(id);
    if (!o) return out.push({ kind: 'metric-added', name: x.name, to: x.formula });
    if (squash(o.formula) !== squash(x.formula)) out.push({ kind: 'formula', name: x.name, from: o.formula, to: x.formula });
    if (o.name !== x.name) out.push({ kind: 'renamed', name: x.name, from: o.name, to: x.name });
    if ((o.desc || '') !== (x.desc || '')) out.push({ kind: 'meaning', name: x.name, from: o.desc || '', to: x.desc || '' });
  });
  A.forEach((o, id) => { if (!B.has(id)) out.push({ kind: 'metric-removed', name: o.name, from: o.formula }); });
  const sa = JSON.stringify((a.spec.model || {}).scope || []), sb = JSON.stringify((b.spec.model || {}).scope || []);
  if (sa !== sb) out.push({ kind: 'scope', name: '', from: ((a.spec.model || {}).scope || []).join(' · '), to: ((b.spec.model || {}).scope || []).join(' · ') });
  qb.forEach((q, l) => {
    const o = qa.get(l);
    if (!o) return out.push({ kind: 'query-added', name: l });
    const n0 = out.length;
    if (q.read && q.read.ok && o.read && o.read.ok) {
      const x = new Map(o.read.outputs.map((c) => [low(c.name), c])), y = new Map(q.read.outputs.map((c) => [low(c.name), c]));
      y.forEach((c, k) => { const p = x.get(k); if (!p) out.push({ kind: 'column-added', name: c.name, query: l, to: c.expr }); else if (squash(p.expr) !== squash(c.expr)) out.push({ kind: 'source', name: c.name, query: l, from: p.expr, to: c.expr }); });
      x.forEach((p, k) => { if (!y.has(k)) out.push({ kind: 'column-removed', name: p.name, query: l, from: p.expr }); });
      const fx = o.read.filters.map((f) => f.text), fy = q.read.filters.map((f) => f.text);
      const add = fy.filter((f) => !fx.some((g) => squash(g) === squash(f))), gone = fx.filter((f) => !fy.some((g) => squash(g) === squash(f)));
      if (add.length || gone.length) out.push({ kind: 'rows', name: l, query: l, from: gone.join(' · '), to: add.join(' · ') });
      const js = (r) => r.joins.map((j) => [j.keeps ? 'keeps' : 'drops', tail(j.left), tail(j.right), j.leftCols.join(), j.rightCols.join()].join('|')).sort().join('\n');
      const ts = (r) => r.tables.map((t) => t.key).sort().join(', ');
      if (ts(o.read) !== ts(q.read)) out.push({ kind: 'tables', name: l, query: l, from: ts(o.read), to: ts(q.read) });
      else if (js(o.read) !== js(q.read)) out.push({ kind: 'joins', name: l, query: l });
      if (String(o.read.grain || '') !== String(q.read.grain || '')) out.push({ kind: 'grain', name: l, query: l, from: (o.read.grain || []).join(', '), to: (q.read.grain || []).join(', ') });
    }
    const bare = (t) => String(t || '').replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();
    if (out.length === n0 && bare(o.text) !== bare(q.text)) out.push({ kind: 'sql', name: l, query: l });
  });
  qa.forEach((q, l) => { if (!qb.has(l)) out.push({ kind: 'query-removed', name: l }); });
  if (JSON.stringify(a.spec.period || null) !== JSON.stringify(b.spec.period || null)) out.push({ kind: 'period', name: '' });
  if (!out.length && ((a.html !== undefined && a.html !== b.html) || JSON.stringify(a.spec.page) !== JSON.stringify(b.spec.page))) out.push({ kind: 'page', name: '' });
  return out;
}

module.exports = { GUIDE, GUIDE_DECLARED, check, has, forPage, template, view, visuals, titles, diff, squash, FORMATS };
