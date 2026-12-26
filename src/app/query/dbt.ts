/* query/dbt.ts — reads the files dbt writes to its target folder: manifest.json and, when given, semantic_manifest.json and
 * catalog.json. It takes out what Dixi uses (tables, descriptions, tests that tell a key, metrics) and nothing else: compiled
 * SQL, macros and variables are never looked at. It runs no dbt, opens no connection and keeps nothing (see dbt.js).
 *
 *   pick(files)  the few parts of the files that read() needs. The browser sends only these, so the SQL of the models never
 *                leaves the computer of the person, and a file of tens of MB becomes a small request.
 *   read(files)  → { project, dbt, schema, adapter, made, typed (catalog.json was given), notices: [], tables: [], metrics: [] }
 *
 * A metric of dbt becomes a formula only when the formula gives exactly the same number. Otherwise it carries `why`, a sentence
 * for people. Everything in the files is text somebody else wrote: values are checked, cut to a length and put on one line, and
 * no name from a file is ever used as a key of a normal object.
 * Browser: window.DixiDbt. Node: require('./query/dbt.js'). */
import type { Dict } from '../types/core.js';
import Q = require('./engine.js');
/** A piece of an expression: its text, and whether it surely has decimals. */
interface Part { s: string; d: boolean }
interface Column { name: string; type: string; desc: string; label?: string; filled?: boolean; extra?: boolean }
interface Table { id: string; kind: string; name: string; desc: string; cols: Column[]; keys: string[][]; joins: { col: string; to: string; toCol: string }[] }

var KNOWN = [10, 11, 12];                               // dbt 1.6, 1.7, and 1.8 and later
var MAX = { tables: 5000, columns: 200000, metrics: 500, tableText: 1000, colText: 300, expr: 1500 };
// Sources where 1 / 2 is 0.5. Everywhere else a division of two whole numbers may drop the decimals.
var DECIMAL = ['bigquery', 'snowflake', 'databricks', 'spark', 'fabricspark', 'duckdb', 'mysql', 'oracle', 'clickhouse'];

function isObj(x: any) { return !!x && typeof x === 'object' && !Array.isArray(x); }
function text(x: any) { return typeof x === 'string' ? x : ''; }
/** One line, whatever was written: no line breaks, control or invisible characters. */
function line(x: any) { return text(x).slice(0, 20000).replace(/[\s\p{C}\p{Z}]+/gu, ' ').trim(); }
/** SQL on one line, with every quoted text exactly as written: 'a  b' is another value than 'a b'. */
function sql(x: any) {
  var s = text(x), out = '', at = 0, re = /'(?:[^']|'')*'|"(?:[^"]|"")*"/g, m;
  if (JINJA.test(s)) throw fail(WHY.filter);
  if (s.length > 20000) throw fail('Its SQL is longer than 20,000 characters.');
  var code = function (t: string) {
    if (/['"]/.test(t)) throw fail('Its SQL has a quotation mark that is not closed.');
    if (/;|--|\/\*|#/.test(t)) throw fail('Its SQL contains a comment or a semicolon.');
    return t.replace(/[\s\p{C}\p{Z}]+/gu, ' ');
  };
  while ((m = re.exec(s))) {
    if (/[\p{C}\p{Zl}\p{Zp}]/u.test(m[0])) throw fail('Its SQL contains text with a line break or an invisible character.');
    out += code(s.slice(at, m.index)) + m[0]; at = re.lastIndex;
  }
  return (out + code(s.slice(at))).trim();
}
function name(x: any) { return line(x).slice(0, 300); }
function arr(x: any) { return Array.isArray(x) ? x : []; }
/** The entries of an object as a list; a list stays one (semantic_manifest.json writes lists). */
function each(x: any) { return Array.isArray(x) ? x.filter(isObj).map(function (v) { return [text(v.unique_id) || text(v.name), v]; }) : isObj(x) ? Object.keys(x).map(function (k) { return [k, x[k]]; }).filter(function (e) { return isObj(e[1]); }) : []; }
function fail(m: string) { var e = new Error(m); e.user = true; return e; }

// ── the parts that are needed ─────────────────────────────────────────────────────────────────
function only(o: any, keys: string[]) { var r: Dict = {}; keys.forEach(function (k) { if (o[k] !== undefined && o[k] !== null) r[k] = o[k]; }); return r; }
function mapOf(x: any, fn: (v: any) => any) { var r = Object.create(null); each(x).forEach(function (e) { var v = fn(e[1]); if (v) r[e[0]] = v; }); return r; }
function columns(x: any) { return mapOf(x, function (c) { return only(c, ['name', 'description', 'data_type']); }); }
var TABLES = ['model', 'seed', 'snapshot'];
function pick(files: any) {
  var m = files && files.manifest, s = files && files.semantic, c = files && files.catalog, out: Dict = {};
  if (isObj(m)) {
    out.manifest = { metadata: only(isObj(m.metadata) ? m.metadata : {}, ['dbt_schema_version', 'dbt_version', 'generated_at', 'project_name', 'adapter_type']),
      nodes: mapOf(m.nodes, function (n) {
        var config = isObj(n.config) ? n.config : {};
        if (TABLES.indexOf(n.resource_type) >= 0) return Object.assign(only(n, ['resource_type', 'name', 'alias', 'database', 'schema', 'description']), { columns: columns(n.columns), config: only(config, ['materialized', 'enabled']) });
        var t = n.resource_type === 'test' && isObj(n.test_metadata) ? n.test_metadata : null; if (!t) return null;
        return Object.assign(only(n, ['resource_type', 'attached_node', 'column_name']), { config: only(config, ['where', 'enabled']), depends_on: { nodes: arr(isObj(n.depends_on) ? n.depends_on.nodes : null) },
          test_metadata: { name: t.name, namespace: t.namespace, kwargs: only(isObj(t.kwargs) ? t.kwargs : {}, ['column_name', 'field', 'combination_of_columns']) } });
      }),
      sources: mapOf(m.sources, function (n) { return Object.assign(only(n, ['name', 'identifier', 'database', 'schema', 'description']), { columns: columns(n.columns), config: only(isObj(n.config) ? n.config : {}, ['enabled']) }); }),
      metrics: mapOf(m.metrics, pickMetric), semantic_models: mapOf(m.semantic_models, pickSemantic) };
    if (!isObj(m.nodes)) delete out.manifest.nodes;
  }
  if (isObj(s)) out.semantic = { metrics: each(s.metrics).map(function (e) { return pickMetric(e[1]); }), semantic_models: each(s.semantic_models).map(function (e) { return pickSemantic(e[1]); }) };
  if (isObj(c)) {
    var types = function (x: any) { return mapOf(x, function (n) { return { columns: mapOf(n.columns, function (k) { return only(k, ['name', 'type']); }) }; }); };
    out.catalog = { nodes: types(c.nodes), sources: types(c.sources) };
  }
  return out;
}
function pickMetric(n: any) { return Object.assign(only(n, ['name', 'label', 'description', 'type', 'type_params', 'filter', 'calculation_method']), { config: only(isObj(n.config) ? n.config : {}, ['enabled']) }); }
function pickSemantic(n: any) { return only(n, ['name', 'node_relation', 'depends_on', 'measures', 'dimensions']); }

// ── reading ───────────────────────────────────────────────────────────────────────────────────
function read(files: any) {
  var m = files && files.manifest;
  if (!isObj(m) || !isObj(m.metadata) || !isObj(m.nodes)) throw fail('This is not the manifest.json of a dbt project. Select the file manifest.json in the folder "target".');
  var f = pick(files), man = f.manifest, meta = man.metadata, v = /\/manifest\/v(\d+)\.json/.exec(text(meta.dbt_schema_version)), schema = v ? Number(v[1]) : 0, notices = [];
  if (!schema) throw fail('The file does not say which version of the manifest it is. Select the manifest.json that dbt wrote to the folder "target".');
  if (schema < 7) throw fail('This manifest was written by a version of dbt before 1.3, which Dixi cannot read. Upgrade dbt and create the file again.');
  if (schema < KNOWN[0]) notices.push('This file was written by dbt 1.5 or earlier. Tables, descriptions and tests are read. Metrics of that version have another form and are not imported.');
  if (schema > KNOWN[KNOWN.length - 1]) notices.push('This file has a newer format (version ' + schema + ') than the ones Dixi knows (up to ' + KNOWN[KNOWN.length - 1] + '). It could be read. Check the list below with care before you import.');
  var cut = { n: 0 }, tables = readTables(man, f.catalog, cut), byId = new Map(tables.map(function (t) { return [t.id, t]; }));
  var tests = readTests(man, byId);
  var sem = each(man.semantic_models), mets = each(man.metrics);
  if (!mets.length && f.semantic) { sem = each(f.semantic.semantic_models); mets = each(f.semantic.metrics); }
  var adapter = name(meta.adapter_type).toLowerCase(), metrics = readMetrics(mets, sem, tables, byId, adapter, cut);
  if (cut.n) notices.push((cut.n === 1 ? 'One description is' : cut.n + ' descriptions are') + ' longer than Dixi keeps (tables ' + MAX.tableText + ' characters, columns ' + MAX.colText + ', metrics 400) and will end with "…".');
  if (tests.left) notices.push(tests.left === 1 ? 'One test has a "where" condition or an expression instead of a column. It is not used to suggest a key.' : tests.left + ' tests have a "where" condition or an expression instead of a column. They are not used to suggest keys.');
  return { project: name(meta.project_name).slice(0, 100) || 'dbt', dbt: name(meta.dbt_version).slice(0, 40), schema: schema, adapter: adapter, made: name(meta.generated_at).slice(0, 40), typed: !!f.catalog, notices: notices, tables: tables, metrics: metrics };
}
function short(x: any, max: number, cut: { n: number }) { var s = line(x); if (s.length <= max) return s; cut.n++; return s.slice(0, max - 1).trimEnd() + '…'; }

function readTables(man: any, catalog: any, cut: { n: number }) {
  var out: any[] = [], count = 0, types = new Map();
  if (catalog) each(catalog.nodes).concat(each(catalog.sources)).forEach(function (e) { types.set(e[0], each(e[1].columns)); });
  var add = function (id: string, n: any, kind: string) {
    if (isObj(n.config) && (n.config.enabled === false || n.config.materialized === 'ephemeral')) return;       // no table exists
    var alias = name(kind === 'source' ? text(n.identifier) || n.name : text(n.alias) || n.name); if (!alias) return;
    var cols = new Map();
    each(n.columns).forEach(function (c) { var k = name(c[1].name || c[0]); if (k) cols.set(k.toLowerCase(), { name: k, type: name(c[1].data_type).slice(0, 60), desc: short(c[1].description, MAX.colText, cut) }); });
    (types.get(id) || []).forEach(function (c: any) { var k = name(c[1].name || c[0]), x = k && cols.get(k.toLowerCase()); if (!k) return; if (x) x.type = x.type || name(c[1].type).slice(0, 60); else cols.set(k.toLowerCase(), { name: k, type: name(c[1].type).slice(0, 60), desc: '', extra: true }); });      // extra: only the database knows it
    count += cols.size;
    if (out.length >= MAX.tables) throw fail('This project has more than ' + MAX.tables.toLocaleString('en-US') + ' tables, which is the most Dixi reads in one import.');
    if (count > MAX.columns) throw fail('This project has more than ' + MAX.columns.toLocaleString('en-US') + ' columns, which is the most Dixi reads in one import.');
    out.push({ id: name(id), kind: kind, name: [name(n.database), name(n.schema), alias].filter(Boolean).join('.'), desc: short(n.description, MAX.tableText, cut), cols: Array.from(cols.values()), keys: [], joins: [] });
  };
  each(man.nodes).forEach(function (e) { if (TABLES.indexOf(e[1].resource_type) >= 0) add(e[0], e[1], e[1].resource_type); });
  each(man.sources).forEach(function (e) { add(e[0], e[1], 'source'); });
  return out;
}

/** unique, not_null and relationships; and the test of dbt_utils for a key of several columns. */
function readTests(man: any, byId: Map<string, Table>) {
  var left = 0, plain = function (c: any) { var s = name(c).replace(/^["`[]|["`\]]$/g, ''); return /^[\p{L}_][\p{L}\p{N}_$ ]*$/u.test(s) ? s : ''; };
  each(man.nodes).forEach(function (e) {
    var n = e[1], t = n.test_metadata; if (n.resource_type !== 'test' || !isObj(t) || (n.config && n.config.enabled === false)) return;
    var kind = text(t.name), k = isObj(t.kwargs) ? t.kwargs : {}, on = arr(n.depends_on && n.depends_on.nodes).map(text);
    if (['unique', 'not_null', 'relationships', 'unique_combination_of_columns'].indexOf(kind) < 0) return;
    var own = byId.get(text(n.attached_node)) || (on.length === 1 ? byId.get(on[0]) : null); if (!own) return;
    if (n.config && n.config.where) { left++; return; }
    var several = arr(k.combination_of_columns), cols = kind === 'unique_combination_of_columns' ? several.map(plain) : [plain(text(n.column_name) || k.column_name)];
    if (!cols.length || cols.length > 5 || !cols.every(Boolean)) { left++; return; }
    if (kind === 'not_null') { own!.cols.forEach(function (c) { if (c.name.toLowerCase() === cols[0].toLowerCase()) c.filled = true; }); return; }
    if (kind !== 'relationships') { if (own.keys.length < 5) own.keys.push(cols); return; }
    var to = on.filter(function (x) { return x !== own!.id; }), field = plain(k.field);
    if (!field) { left++; return; }
    if (to.length === 1 && byId.has(to[0]) && own.joins.length < 30) own.joins.push({ col: cols[0], to: to[0], toCol: field });
  });
  return { left: left };
}

// ── metrics ───────────────────────────────────────────────────────────────────────────────────
var JINJA = /\{\{|\{%|\{#/;
var AGG: Dict<string> = { sum: 'SUM', min: 'MIN', max: 'MAX', average: 'AVG', count: 'COUNT', count_distinct: 'COUNTD', median: 'MEDIAN' };
var WHY = {
  filter: 'It has a filter in the template language of dbt (Jinja), which Dixi does not evaluate. Create this metric in Dixi and set its scope.',
  offset: 'It compares with another period (offset). In Dixi, readers choose the comparison in Explore.',
  expression: 'It has an expression in the template language of dbt (Jinja), which Dixi does not evaluate. Create this metric in Dixi.',
  shape: 'It has a filter in a form Dixi cannot read. Create this metric in Dixi and set its scope.',
  old: 'It was written for dbt 1.5 or earlier. Upgrade dbt and create the file again.'
};
/** The expression when it is one column. */
function lone(x: string) { return /^[\p{L}_][\p{L}\p{N}_$]*$/u.test(x) ? x : ''; }
/** The conditions of a filter as plain SQL. dbt 1.6 writes { where_sql_template }, later versions { where_filters: [{ … }] }.
 *  A filter that is there and cannot be read is an error: without it the number would be another one. */
function conditions(x: any, depth?: number): string[] {
  depth = depth || 0; if (depth > 4) throw fail(WHY.shape);
  if (x === undefined || x === null || x === '') return [];
  if (Array.isArray(x)) return ([] as string[]).concat.apply([], x.map(function (y) { return conditions(y, depth + 1); }));
  if (typeof x === 'string') { var s = sql(x); return s ? [s] : []; }
  if (!isObj(x) || Object.keys(x).some(function (k) { return ['where_filters', 'where_sql_template'].indexOf(k) < 0 && x[k] !== null; })) throw fail(WHY.shape);
  if (x.where_filters !== undefined && x.where_filters !== null && !Array.isArray(x.where_filters)) throw fail(WHY.shape);
  if (x.where_sql_template !== undefined && x.where_sql_template !== null && typeof x.where_sql_template !== 'string') throw fail(WHY.shape);
  return conditions(x.where_filters, depth + 1).concat(conditions(x.where_sql_template, depth + 1));
}
/** An expression as written; a number stays one («count of 1»). */
function written(x: any) {
  if (x === undefined || x === null) return '';
  if (typeof x !== 'string' && typeof x !== 'number') throw fail('Its expression is in a form Dixi cannot read.');
  return String(x);
}
function readMetrics(mets: any[], sem: any[], tables: Table[], byId: Map<string, Table>, adapter: string, cut: { n: number }) {
  if (mets.length > MAX.metrics) throw fail('This project has ' + mets.length.toLocaleString('en-US') + ' metrics. Dixi reads at most ' + MAX.metrics + ' in one import.');
  var measures = new Map(), models = new Map(), byName = new Map(), done = new Map(), out: any[] = [];
  sem.forEach(function (e) {
    var s = e[1], r = isObj(s.node_relation) ? s.node_relation : {}, full = [r.database, r.schema_name, r.alias].map(name).filter(Boolean).join('.');
    var t = arr(isObj(s.depends_on) ? s.depends_on.nodes : null).map(function (x) { return byId.get(text(x)); }).filter(Boolean)[0] || tables.filter(function (x) { return x.name.toLowerCase() === full.toLowerCase(); })[0] || null;
    var o = { table: t }; models.set(name(s.name), o);
    arr(s.measures).filter(isObj).forEach(function (x) { var k = name(x.name); measures.set(k, measures.has(k) ? { twice: true } : { m: x, of: o }); });
    // what the semantic model calls a column, when it is that column and nothing else
    if (t) arr(s.dimensions).filter(isObj).forEach(function (d) { var c = name(d.expr) || name(d.name), l = line(d.label).slice(0, 80); if (l) t.cols.forEach(function (x) { if (!x.label && x.name.toLowerCase() === c.toLowerCase()) x.label = l; }); });
  });
  mets.forEach(function (e) { var m = e[1], n = name(m.name); if (n && !(isObj(m.config) && m.config.enabled === false)) byName.set(n, m); });

  function one(n: string) {
    if (done.has(n)) return done.get(n) || { why: 'It is built on itself.' };
    done.set(n, null);
    var m = byName.get(n), r = { name: n, label: line(m.label).slice(0, 80) || n, desc: short(m.description, 400, cut), type: name(m.type).toLowerCase() }, d;
    try { d = formula(m, r.type); } catch (x) { if (!x.user) throw x; d = { why: x.message }; }
    Object.assign(r, d); done.set(n, r); out.push(r);
    return r;
  }
  function formula(m: any, type: string) {
    var p = isObj(m.type_params) ? m.type_params : null;
    if (!p) throw fail(WHY.old);
    if (p.is_private) throw fail('It is marked as private in dbt.');
    if (type === 'cumulative') throw fail('Cumulative metrics (running totals and rolling windows) are not supported. In Explore, add "Running total" to a measure instead.');
    if (type === 'conversion') throw fail('Conversion metrics are not supported.');
    if (type === 'simple') return simple(m, p);
    if (type !== 'ratio' && type !== 'derived') throw fail('Metrics of the type "' + type.slice(0, 40) + '" are not supported.');
    if (conditions(m.filter).length) throw fail('It has a filter on top of other metrics. Create this metric in Dixi.');
    var list = type === 'ratio' ? [p.numerator, p.denominator] : arr(p.metrics), parts = new Map();
    list.forEach(function (x) {
      x = isObj(x) ? x : { name: x }; var n = name(x.name);
      if (!n || !byName.has(n)) throw fail('It is built on "' + n.slice(0, 80) + '", which is not a metric in this file.');
      var w; try { w = conditions(x.filter).length; } catch (e) { w = 1; }
      if (w) throw fail('It uses "' + n + '" with an extra filter. Create this metric in Dixi and set its scope.');
      if (x.offset_window || x.offset_to_grain) throw fail(WHY.offset);
      var part = one(n); if (part.why) throw fail('It is built on "' + n + '", which cannot be imported.');
      parts.set(name(x.alias) || n, { name: n, decimal: !!part.decimal });
    });
    if (type === 'ratio') return { uses: Array.from(new Set(Array.from(parts.values()).map(function (x) { return x.name; }))), calc: '[' + name(isObj(list[0]) ? list[0].name : list[0]) + '] / [' + name(isObj(list[1]) ? list[1].name : list[1]) + ']', decimal: true };
    if (JINJA.test(written(p.expr))) throw fail(WHY.expression);
    var c = arithmetic(sql(written(p.expr)), parts, DECIMAL.indexOf(adapter) >= 0);
    return { uses: c.uses, calc: c.text, decimal: c.decimal };
  }
  function simple(m: any, p: any) {
    var inp = isObj(p.measure) ? p.measure : typeof p.measure === 'string' ? { name: p.measure } : null, agg, expr, model, extra = null, spaced;
    if (isObj(p.metric_aggregation_params) && !(inp && measures.has(name(inp.name)))) {             // the form of 2026: no measure, the metric says it itself
      var a = p.metric_aggregation_params;
      agg = name(a.agg); expr = written(a.expr) || written(p.expr) || name(m.name); model = models.get(name(a.semantic_model)); spaced = a.non_additive_dimension;
    } else {
      if (!inp || !name(inp.name)) throw fail('The file does not say how it is calculated.');
      var x = measures.get(name(inp.name));
      if (!x) throw fail('Its measure "' + name(inp.name).slice(0, 80) + '" is not in this file.');
      if (x.twice) throw fail('Its measure "' + name(inp.name).slice(0, 80) + '" exists in more than one semantic model.');
      agg = name(x.m.agg); expr = written(x.m.expr) || name(x.m.name); model = x.of; spaced = x.m.non_additive_dimension; extra = inp;
    }
    var rows = conditions(m.filter).concat(conditions(extra && extra.filter));
    if ([p, extra || {}].some(function (o) { return o.join_to_timespine || (o.fill_nulls_with !== undefined && o.fill_nulls_with !== null); })) throw fail('dbt fills days without data for it, which a formula in Dixi cannot do.');
    if (spaced) throw fail('It must not be added up over "' + (name(isObj(spaced) ? spaced.name : spaced).slice(0, 80) || 'one of its dimensions') + '" (non-additive dimension). A formula in Dixi adds up every row.');
    if (!model || !model.table) throw fail('The table it is calculated on is not in this file, or exists only inside other queries (ephemeral).');
    if (JINJA.test(expr)) throw fail(WHY.expression);
    expr = sql(expr);
    if (expr.length > MAX.expr) throw fail('Its expression is longer than ' + MAX.expr.toLocaleString('en-US') + ' characters.');
    agg = agg.toLowerCase();
    var base = { table: model.table.name, rows: rows };
    if (agg === 'percentile') {
      var o = isObj(a && a.agg_params) ? a.agg_params : x && isObj(x.m.agg_params) ? x.m.agg_params : {}, share = Number(o.percentile);
      if (o.use_discrete_percentile || o.use_approximate_percentile) throw fail('It is a ' + (o.use_discrete_percentile ? 'discrete' : 'approximate') + ' percentile. PERCENTILE in Dixi is exact and continuous, so the number could differ.');
      if (!(share > 0 && share < 1)) throw fail('It is a percentile, and the file does not say which one.');
      return Object.assign(base, { fn: Q.percentile(share).toUpperCase(), expr: expr, col: lone(expr) });
    }
    if (agg === 'sum_boolean') return Object.assign(base, { fn: 'SUM', expr: 'CASE WHEN ' + expr + ' THEN 1 ELSE 0 END', col: '' });
    var fn = Object.prototype.hasOwnProperty.call(AGG, agg) ? AGG[agg] : '';
    if (!fn) throw fail('The aggregation "' + agg.slice(0, 40) + '" is not supported.');
    if (fn === 'COUNT' && /^(1|\*)$/.test(expr)) return Object.assign(base, { fn: fn, expr: '*', col: '' });
    return Object.assign(base, { fn: fn, expr: expr, col: lone(expr) });
  }
  byName.forEach(function (m, n) { one(n); });
  return out;
}

/** The expression of a derived metric → a formula of Dixi. Only + - * / ( ) ABS, numbers and the names of its metrics; and
 *  «a / NULLIF(b, 0)», which is what «/» already means in Dixi: empty when the lower part is 0. */
function arithmetic(src: string, parts: Map<string, any>, decimals: boolean) {
  if (!src) throw fail('The file does not say how it is calculated.');
  var toks: any[] = [], re = /\s*(\d+(?:\.\d+)?(?![\w.])|[\p{L}_][\p{L}\p{N}_$]*|[()+\-*\/,])/uy, i = 0, k = 0, depth = 0, uses: any[] = [], low = new Map();
  parts.forEach(function (v, n) { low.set(n.toLowerCase(), v); });
  var odd = function (t: any) { return fail('Its expression uses "' + String(t).slice(0, 30) + '". A formula on other metrics can use only + - * / and ABS.'); };
  src = src.trim();
  while (i < src.length) { re.lastIndex = i; var m = re.exec(src); if (!m) throw odd(src.slice(i).trim().split(/\s/)[0]); toks.push(m[1]); i = re.lastIndex; }
  var is = function (t: string) { return toks[k] !== undefined && toks[k].toUpperCase() === t; };
  var want = function (t: string) { if (!is(t)) throw toks[k] === undefined ? fail('Its expression is not complete.') : odd(toks[k]); k++; };
  function sum(): Part { var a = term(); while (is('+') || is('-')) { var op = toks[k++], b = term(); a = { s: a.s + ' ' + op + ' ' + b.s, d: a.d || b.d }; } return a; }
  function term(): Part {
    var a = factor();
    while (is('*') || is('/')) {
      var op = toks[k++], b;
      if (op === '/' && is('NULLIF') && toks[k + 1] === '(') { k += 2; b = sum(); want(','); if (!is('0')) throw odd('NULLIF'); k++; want(')'); b = { s: '(' + b.s + ')', d: b.d }; }
      else b = factor();
      if (op === '/' && !decimals && !a.d && !b.d) throw fail('It divides two metrics, and in this database a division of whole numbers drops the decimals. Make it a metric of the type "ratio" in dbt, or multiply by 1.0 first.');
      a = { s: a.s + ' ' + op + ' ' + b.s, d: a.d || b.d };
    }
    return a;
  }
  function factor(): Part {
    if (++depth > 50) throw fail('Its expression has too many nested levels.');
    try {
      var t = toks[k++], a;
      if (t === undefined) throw fail('Its expression is not complete.');
      if (t === '-') { a = factor(); return { s: '-' + a.s, d: a.d }; }
      if (t === '(') { a = sum(); want(')'); return { s: '(' + a.s + ')', d: a.d }; }
      if (/^\d/.test(t)) return { s: t, d: t.indexOf('.') >= 0 };
      if (/^abs$/i.test(t) && is('(')) { k++; a = sum(); want(')'); return { s: 'ABS(' + a.s + ')', d: a.d }; }
      var p = parts.get(t) || low.get(t.toLowerCase()); if (!p || is('(')) throw odd(t);
      if (uses.indexOf(p.name) < 0) uses.push(p.name);
      return { s: '[' + p.name + ']', d: p.decimal };
    } finally { depth--; }
  }
  var r = sum(); if (k < toks.length) throw odd(toks[k]);
  if (!uses.length) throw fail('Its expression uses no metric.');
  return { text: r.s, uses: uses, decimal: r.d };
}

export = { pick, read, KNOWN, MAX };
