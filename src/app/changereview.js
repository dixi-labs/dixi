// changereview.js — what a draft changes, and whether it can change a number (the approvals design notes).
//
// diff(a, b)      two packages (sources.js readPackage) → every difference, by name. Nothing is left out: what has no name of its own ends up
//                 in «Other settings changed».
// levelOf(change) 'one' = appearance, one reviewer is enough · 'second' = can change a number or open rows, a second person looks at it.
//                 The list below names what one person may approve; anything else, known or not, needs the second.
// numbers(A, B)   the published figures next to those of the draft, read from the two report files. Asks no source.
//
// Pure functions: no files, no state. Used by draftreview.js, sources.js and change-numbers.mjs.
'use strict';
const M = require('./query/metric.js');
const E = require('./query/engine.js');

const ONE_PERSON = new Set(['title', 'renamed', 'meaning', 'label', 'page-text', 'page-look', 'chart-added', 'chart-removed', 'chart-look', 'order', 'sql-comment', 'memory']);
const levelOf = (change) => (ONE_PERSON.has(change.kind) ? 'one' : 'second');

const low = (s) => String(s).toLowerCase();
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const squash = (s) => low(s).replace(/[`"[\]\s]/g, '');
const tail = (n) => low(n).split('.').pop();
/** JSON with the keys in one order, so that moving a key is not a change. */
const stable = (v) => JSON.stringify(v, (k, x) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((n) => [n, x[n]])) : x));
const same = (x, y) => stable(x === undefined ? null : x) === stable(y === undefined ? null : y);
const words = (v) => (v === undefined || v === null || v === '' ? '' : typeof v === 'object' ? stable(v).slice(0, 300) : String(v));
const listOf = (x) => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);

/** SQL without comments and spare spaces, or the text itself when a comment cannot be told from a string for sure (backslashes, dollar
 *  quotes, nested comments, «--» without a space, which MySQL reads as two minus signs). Hints are not comments. */
function canonSql(sql) {
  const s = String(sql || '').replace(/\r\n?/g, '\n');
  if (/\$[A-Za-z_]*\$/.test(s)) return s;
  let out = '', i = 0;
  while (i < s.length) {
    const c = s[i], two = s.slice(i, i + 2);
    if (c === "'" || c === '"' || c === '`') {
      const end = s.indexOf(c, i + 1), text = end < 0 ? '' : s.slice(i, end + 1);
      if (end < 0 || text.includes('\\')) return s;
      out += text; i = end + 1;
    } else if (two === '--') {
      if (i + 2 < s.length && !/\s/.test(s[i + 2])) return s;
      const end = s.indexOf('\n', i); out += ' '; i = end < 0 ? s.length : end;
    } else if (two === '/*') {
      const end = s.indexOf('*/', i + 2), text = end < 0 ? '' : s.slice(i, end + 2);
      if (end < 0 || text.indexOf('/*', 2) >= 0) return s;
      out += /^\/\*[+!]/.test(text) ? text : ' '; i = end + 2;
    } else if (/\s/.test(c)) { out += ' '; i++; } else { out += c; i++; }
  }
  // spaces inside strings stay: only what lies between them is shortened
  return out.split(/('[^']*'|"[^"]*"|`[^`]*`)/).map((x, n) => (n % 2 ? x : x.replace(/ +/g, ' '))).join('').trim().replace(/;\s*$/, '').trim();
}
/** A page an author wrote → { code, look }: `look` is the text and the style sheets, `code` everything that could calculate or hide a number. */
function splitPage(html) {
  const code = [], look = [], re = /<!--[\s\S]*?-->|<script\b(?:"[^"]*"|'[^']*'|[^'">])*>[\s\S]*?<\/script\s*>|(<style\b(?:"[^"]*"|'[^']*'|[^'">])*>)([\s\S]*?)<\/style\s*>|<[a-z/!?](?:"[^"]*"|'[^']*'|[^'">])*>/gi;
  let at = 0, m; const s = String(html || '');
  // a «<» that did not close as a tag is not text to a browser: count it as code
  const text = (t) => { (/<[a-z/!?]/i.test(t) ? code : look).push(t.replace(/\s+/g, ' ').trim()); code.push('·'); };
  while ((m = re.exec(s))) {
    // a script or style that is not closed: the browser reads the rest another way than this function does, so all of it is code
    if (m[1] === undefined && /^<(script|style)\b(?![\s\S]*<\/\1\s*>$)/i.test(m[0])) return { code: s, look: '' };
    text(s.slice(at, m.index));
    if (m[1] && !m[2].includes('<')) { code.push(m[1]); look.push(m[2]); } else code.push(m[0]);
    at = m.index + m[0].length;
  }
  text(s.slice(at));
  return { code: code.join('\n'), look: look.join('\n') };
}

const compiled = (spec) => { const m = spec.model || {}; return M.compile(m.metrics || [], m.columns || {}); };
/** A formula with every name replaced by what it stands for: a renamed column or metric can change what [Revenue] means. */
const resolved = (comp, id) => { try { return M.text(comp.ast(id)); } catch { return '?'; } };

const METRIC_SETTINGS = ['format', 'good', 'compare', 'owner', 'metric', 'differs'];
const COLUMN_SETTINGS = ['use', 'source', 'notAcross'];
const UNITS = ['K', 'M', 'B', 'T'];
const BLOCK_NUMBERS = ['metrics', 'query', 'compare', 'period', 'time', 'top'];             // what a chart shows
const BLOCK_LOOK = ['chart', 'title', 'sub', 'text', 'by', 'split', 'grain', 'sort', 'w', 'h', 'id'];
const byKey = (list, key) => new Map((Array.isArray(list) ? list : []).filter(isObj).map((x) => [x[key], x]));

/** a, b: { spec, html, files?, queries: [{ label, text, read, connection, mode }] } → [{ kind, name, from?, to?, query?, field? }], a the older one. */
function diff(a, b) {
  const out = [], A = a.spec || {}, B = b.spec || {}, ma = isObj(A.model) ? A.model : {}, mb = isObj(B.model) ? B.model : {};
  const add = (kind, name, o) => { out.push(Object.assign({ kind, name: name || '' }, o)); };
  const change = (kind, name, x, y, o) => { if (!same(x, y)) add(kind, name, Object.assign({ from: words(x), to: words(y) }, o)); };

  // ── what is calculated ──
  const xa = byKey(ma.metrics, 'id'), xb = byKey(mb.metrics, 'id'), ca = compiled(A), cb = compiled(B);
  xb.forEach((x, id) => {
    const o = xa.get(id);
    if (!o) return add('metric-added', x.name, { to: x.formula });
    const trim = (f) => canonSql(f).replace(/ /g, '');
    if (trim(o.formula) !== trim(x.formula)) add('formula', x.name, { from: o.formula, to: x.formula, metric: id });
    else if (resolved(ca, id) !== resolved(cb, id)) add('formula', x.name, { from: resolved(ca, id), to: resolved(cb, id), metric: id });
    if (o.name !== x.name) add('renamed', x.name, { from: o.name, to: x.name });
    change('meaning', x.name, o.desc || '', x.desc || '');
    METRIC_SETTINGS.forEach((k) => change('metric-setting', x.name, o[k], x[k], { field: k, metric: id }));
  });
  xa.forEach((o, id) => { if (!xb.has(id)) add('metric-removed', o.name, { from: o.formula }); });
  const kept = (x, y) => [...x.keys()].filter((k) => y.has(k)).join();
  if (kept(xa, xb) !== kept(xb, xa)) add('order', '', { field: 'metrics' });
  change('scope', '', listOf(ma.scope).join(' · '), listOf(mb.scope).join(' · '));
  const cols = [isObj(ma.columns) ? ma.columns : {}, isObj(mb.columns) ? mb.columns : {}];
  [...new Set(cols.flatMap(Object.keys))].forEach((c) => {
    const x = cols[0][c] || {}, y = cols[1][c] || {};
    if (!same([x.label, x.desc], [y.label, y.desc])) add('label', c, { from: x.label || c, to: y.label || c });
    COLUMN_SETTINGS.forEach((k) => change('column-setting', y.label || x.label || c, x[k], y[k], { field: k, column: c }));
  });
  ['tables', 'datasets', 'reconcile'].forEach((k) => change('model', k, ma[k], mb[k], { field: k }));

  // ── the queries ──
  const qa = new Map((a.queries || []).map((q) => [q.label, q])), qb = new Map((b.queries || []).map((q) => [q.label, q])), sa = byKey(A.queries, 'label'), sb = byKey(B.queries, 'label');
  qb.forEach((q, l) => {
    const o = qa.get(l), x = sa.get(l) || {}, y = sb.get(l) || {};
    if (!o) return add('query-added', l);
    change('connection', l, x.connection, y.connection, { query: l });
    if (!same([x.mode || 'import', x.ttl], [y.mode || 'import', y.ttl])) add('mode', l, { query: l, from: x.mode === 'direct' ? 'direct' : 'import', to: y.mode === 'direct' ? 'direct' : 'import' });
    if (!same([x.time, x.clock], [y.time, y.clock])) add('time-column', l, { query: l, from: [x.time, x.clock].filter(Boolean).join(' '), to: [y.time, y.clock].filter(Boolean).join(' ') });
    change('window', l, x.window, y.window, { query: l });
    const n0 = out.length;
    if (q.read && q.read.ok && o.read && o.read.ok) sqlChanges(o.read, q.read, l, add);
    if (o.text !== q.text || !same([x.range, x.path], [y.range, y.path])) {
      const comments = o.kind !== 'script' && q.kind !== 'script' && same([x.range, x.path], [y.range, y.path]) && canonSql(o.text) === canonSql(q.text);
      if (comments && out.length === n0) add('sql-comment', l, { query: l });
      else if (!comments && out.length === n0) add('sql', l, { query: l });
    }
  });
  qa.forEach((q, l) => { if (!qb.has(l)) add('query-removed', l); });
  if (kept(sa, sb) !== kept(sb, sa)) add('other', 'queries', { field: 'order of the queries' });

  // ── who sees which rows, which dates, what the report is called ──
  if (!same(A.rls, B.rls)) add('rls', '', { from: rlsText(A.rls), to: rlsText(B.rls) });
  change('period', '', A.period, B.period);
  change('title', '', A.title, B.title);
  change('memory', '', A.heapMb, B.heapMb);

  // ── the page ──
  const pa = isObj(A.page), pb = isObj(B.page);
  if (pa !== pb || (!pa && !!A.builder !== !!B.builder)) add('page-kind', '');
  else if (pa) pageChanges(A.page, B.page, add, new Map([...xa, ...xb].map(([id, x]) => [id, x.name])));
  else {
    if (ownPage(A) && ownPage(B)) { const x = splitPage(a.html), y = splitPage(b.html); if (x.code !== y.code) add('page-code', ''); else if (x.look !== y.look) add('page-look', ''); }
    visualChanges(ma.visuals, mb.visuals, add);
  }

  // ── files nobody has looked at above, then settings nobody has a name for ──
  const both = ownPage(A) && ownPage(B), seen = (p) => new Set(['spec.json', both ? p.builder : ''].concat(listOf(p.queries).map((x) => x && x.file)).filter(Boolean));
  const fa = a.files || {}, fb = b.files || {}, na = seen(A), nb = seen(B);
  qb.forEach((q, l) => {                          // the text of a query is read up to a limit; its file is compared whole
    const o = qa.get(l), x = (sa.get(l) || {}).file, y = (sb.get(l) || {}).file;
    if (o && x && y && fa[x] !== fb[y] && o.text === q.text) add('sql', l, { query: l });
  });
  [...new Set(Object.keys(fa).concat(Object.keys(fb)))].sort().forEach((f) => { if (fa[f] !== fb[f] && ((f in fa && !na.has(f)) || (f in fb && !nb.has(f)))) add('file', f, { from: f in fa ? 'present' : '', to: f in fb ? 'present' : '' }); });
  const left = differing(rest(A), rest(B));
  if (left.length) add('other', left.slice(0, 6).join(', ') + (left.length > 6 ? ', …' : ''), { field: 'spec.json' });
  return out.map((d) => Object.assign(d, { level: levelOf(d) }));
}
/** The page is one HTML file the package names: its text and styles can be told from its code. */
const ownPage = (spec) => typeof spec.builder === 'string' && /\.html$/i.test(spec.builder);
const rlsText = (r) => (!isObj(r) ? 'off' : [`by ${listOf(r.dimension || r.dimensions).join(', ') || '?'}`, listOf(r.public).length ? `open to everyone: ${listOf(r.public).join(', ')}` : ''].filter(Boolean).join('; '));

/** Two readings of one query (query/lineage.js). */
function sqlChanges(o, q, l, add) {
  const x = new Map(o.outputs.map((c) => [low(c.name), c])), y = new Map(q.outputs.map((c) => [low(c.name), c]));
  y.forEach((c, k) => { const p = x.get(k); if (!p) add('column-added', c.name, { query: l, to: c.expr }); else if (squash(p.expr) !== squash(c.expr)) add('source', c.name, { query: l, from: p.expr, to: c.expr }); });
  x.forEach((p, k) => { if (!y.has(k)) add('column-removed', p.name, { query: l, from: p.expr }); });
  const fx = o.filters.map((f) => f.text), fy = q.filters.map((f) => f.text);
  const plus = fy.filter((f) => !fx.some((g) => squash(g) === squash(f))), gone = fx.filter((f) => !fy.some((g) => squash(g) === squash(f)));
  if (plus.length || gone.length) add('rows', l, { query: l, from: gone.join(' · '), to: plus.join(' · ') });
  const js = (r) => r.joins.map((j) => [j.keeps ? 'keeps' : 'drops', tail(j.left), tail(j.right), j.leftCols.join(), j.rightCols.join()].join('|')).sort().join('\n');
  const ts = (r) => r.tables.map((t) => t.key).sort().join(', ');
  if (ts(o) !== ts(q)) add('tables', l, { query: l, from: ts(o), to: ts(q) });
  else if (js(o) !== js(q)) add('joins', l, { query: l });
  if (String(o.grain || '') !== String(q.grain || '')) add('grain', l, { query: l, from: (o.grain || []).join(', '), to: (q.grain || []).join(', ') });
}

const blockOf = (b) => Object.assign({}, b, { metrics: listOf(b.metrics !== undefined ? b.metrics : b.metric), metric: undefined, by: listOf(b.by) });
/** The declared page (reportpage.js). A chart keeps its identity by id, by what it shows, by its title, then by its place. */
function pageChanges(x, y, add, names) {
  const bx = listOf(x.blocks).filter(isObj).map(blockOf), by = listOf(y.blocks).filter(isObj).map(blockOf), pair = new Map(), taken = new Set();
  const core = (b) => stable(BLOCK_NUMBERS.map((k) => b[k]));
  const match = (test) => by.forEach((b, i) => { if (pair.has(i)) return; const j = bx.findIndex((o, n) => !taken.has(n) && test(o, b, n, i)); if (j >= 0) { pair.set(i, j); taken.add(j); } });
  match((o, b) => o.id !== undefined && o.id === b.id);
  match((o, b) => core(o) === core(b) && o.chart === b.chart && same(o.by, b.by) && same(o.title, b.title));
  match((o, b) => core(o) === core(b) && b.metrics.length > 0);
  match((o, b) => !!b.title && o.title === b.title);
  match((o, b, n, i) => n === i && o.chart === b.chart);
  const nameOf = (b) => b.title || [b.chart, b.metrics.map((m) => names.get(m) || m).join(', ')].filter(Boolean).join(': ') || 'chart';
  by.forEach((b, i) => {
    if (!pair.has(i)) return add('chart-added', nameOf(b));
    const o = bx[pair.get(i)];
    BLOCK_NUMBERS.forEach((k) => { if (!same(o[k], b[k])) add('chart-numbers', nameOf(b), { field: k, from: words(k === 'metrics' ? o[k].join(', ') : o[k]), to: words(k === 'metrics' ? b[k].join(', ') : b[k]) }); });
    const look = BLOCK_LOOK.filter((k) => !same(o[k], b[k]));
    if (look.length) add('chart-look', nameOf(b), { field: look.join(', '), from: nameOf(o) });
  });
  bx.forEach((b, j) => { if (!taken.has(j)) add('chart-removed', nameOf(b)); });
  const at = by.map((b, i) => pair.get(i)).filter((j) => j !== undefined);
  if (at.some((j, n) => n > 0 && j < at[n - 1])) add('order', '', { field: 'charts' });
  if (!same([x.title, x.subtitle], [y.title, y.subtitle])) add('page-text', '', { from: [x.title, x.subtitle].filter(Boolean).join(' · '), to: [y.title, y.subtitle].filter(Boolean).join(' · ') });
  const wx = isObj(x.words) ? x.words : {}, wy = isObj(y.words) ? y.words : {}, ws = [...new Set(Object.keys(wx).concat(Object.keys(wy)))].filter((k) => wx[k] !== wy[k]);
  if (ws.some((k) => !UNITS.includes(k))) add('page-text', '', { field: 'words' });
  const units = ws.filter((k) => UNITS.includes(k));
  if (units.length) add('page-setting', '', { field: 'units', from: units.map((k) => wx[k] || k).join(', '), to: units.map((k) => wy[k] || k).join(', ') });
  ['locale', 'currency', 'filters'].forEach((k) => { if (!same(x[k], y[k])) add('page-setting', '', { field: k, from: words(x[k]), to: words(y[k]) }); });
}
/** «model.visuals» of a page an author wrote: which chart shows which metric. */
function visualChanges(vx, vy, add) {
  const x = isObj(vx) ? vx : {}, y = isObj(vy) ? vy : {}, of = (v) => (Array.isArray(v) ? { metrics: v } : isObj(v) ? v : {});
  [...new Set(Object.keys(x).concat(Object.keys(y)))].forEach((k) => {
    const o = of(x[k]), n = of(y[k]), name = n.title || o.title || k;
    if (!(k in x)) return add('chart-added', name);
    if (!(k in y)) return add('chart-removed', name);
    if (!same([o.metrics, o.query], [n.metrics, n.query])) add('chart-numbers', name, { field: 'metrics', from: listOf(o.metrics).join(', '), to: listOf(n.metrics).join(', ') });
    if (!same(o.title, n.title)) add('chart-look', name, { field: 'title', from: o.title || k });
  });
}

/** spec.json without every field looked at above. What is left and differs has no name yet: a field added to Dixi later cannot slip through. */
function rest(spec) {
  const s = structuredClone(spec), drop = (o, ks) => { if (isObj(o)) ks.forEach((k) => delete o[k]); return o; };
  drop(s, ['title', 'version', 'note', 'changelog', 'heapMb', 'period', 'rls', 'builder']);           // version, note, changelog: about the package, not the report
  if (Array.isArray(s.queries)) s.queries = Object.fromEntries(s.queries.map((q, i) => [isObj(q) ? q.label : i, drop(q, ['label', 'file', 'connection', 'mode', 'ttl', 'time', 'clock', 'window', 'range', 'path'])]));
  if (isObj(s.model)) {
    const m = drop(s.model, ['scope', 'tables', 'datasets', 'reconcile']);
    if (Array.isArray(m.metrics)) m.metrics = Object.fromEntries(m.metrics.map((x, i) => [isObj(x) ? x.id : i, drop(x, ['id', 'name', 'formula', 'desc'].concat(METRIC_SETTINGS))]));
    if (isObj(m.columns)) Object.values(m.columns).forEach((c) => drop(c, ['label', 'desc'].concat(COLUMN_SETTINGS)));
    if (isObj(m.visuals)) Object.keys(m.visuals).forEach((k) => { if (Array.isArray(m.visuals[k])) delete m.visuals[k]; else drop(m.visuals[k], ['metrics', 'query', 'title']); });
  }
  if (isObj(s.page)) { drop(s.page, ['title', 'subtitle', 'locale', 'currency', 'words', 'filters']); if (Array.isArray(s.page.blocks)) s.page.blocks = s.page.blocks.map((b) => drop(b, ['metric'].concat(BLOCK_NUMBERS, BLOCK_LOOK))).filter((b) => !isObj(b) || Object.keys(b).length); }
  return s;
}
/** The names of what differs. An empty object on one side only (a query, metric or column that was added) already has its own line. */
function differing(x, y, at, out) {
  out = out || []; at = at || '';
  const empty = (v) => v === undefined || (typeof v === 'object' && v !== null && !Object.keys(v).length) || (isObj(v) && Object.values(v).every(empty));
  if (same(x, y) || (empty(x) && empty(y))) return out;
  if ((isObj(x) || x === undefined) && (isObj(y) || y === undefined)) { [...new Set(Object.keys(x || {}).concat(Object.keys(y || {})))].forEach((k) => differing((x || {})[k], (y || {})[k], at ? `${at}.${k}` : k, out)); return out; }
  out.push(at.slice(0, 80)); return out;
}

// ── the numbers ─────────────────────────────────────────────────────────────────────────────────
const DAY = 86400000, MAX_SLICES = 2000, SHOWN = 40;
const isoDay = (v) => { const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(v instanceof Date ? v.toISOString() : String(v === null || v === undefined ? '' : v)); return m ? `${m[1]}-${m[2]}-${m[3] || '01'}` : ''; };
const ms = (d) => Date.parse(d + 'T00:00:00Z'), dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const periodText = (k, grain) => (grain === 'month' ? `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}` : `${grain === 'week' ? 'week of ' : ''}${Number(k.slice(8))} ${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`);
/** The last day of a period that starts on `k`. */
const endOf = (k, grain) => (grain === 'month' ? dayOf(Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)), 0)) : grain === 'week' ? dayOf(ms(k) + 6 * DAY) : k);
/** Days, weeks or months: as fine as both sides are; many days are read by month. */
function grainOf(days) {
  const ds = [...new Set(days)].sort();
  if (ds.length === 1) return 'day';
  if (ds.every((d) => d.endsWith('-01'))) return 'month';
  if (ds.length > 1 && ds.every((d) => (ms(d) - ms(ds[0])) % (7 * DAY) === 0)) return 'week';
  return ms(ds[ds.length - 1]) - ms(ds[0]) > 62 * DAY ? 'month' : 'day';
}
const startOf = (d, grain) => (grain === 'month' ? d.slice(0, 8) + '01' : d);
const equal = (x, y) => x === y || (x !== null && y !== null && Math.abs(x - y) <= 1e-9 * Math.max(Math.abs(x), Math.abs(y)));
const relative = (x, y) => (x === null || y === null ? Infinity : x === 0 ? (y === 0 ? 0 : Infinity) : Math.abs((y - x) / x));

/** Two numbers as text, with as many digits as it takes to tell them apart. */
function pairText(x, y, format) {
  const k = format === 'pct' ? 100 : 1, big = Math.max(Math.abs(x || 0), Math.abs(y || 0)) * k, first = format === 'pct' ? 1 : big >= 1000 ? 0 : big >= 100 ? 1 : 2;
  const t = (v, n) => (v === null ? '–' : (v * k).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v * k) && format !== 'pct' ? 0 : Math.min(n, 2), maximumFractionDigits: n }) + (format === 'pct' ? '%' : ''));
  for (let n = first; n <= 12; n++) if (equal(x, y) || t(x, n) !== t(y, n)) return [t(x, n), t(y, n)];
  return [String(x), String(y)];
}
function changeText(x, y, format) {
  if (x === null || y === null) return '';
  const sign = y > x ? '+' : '−', d = Math.abs(y - x);
  if (format === 'pct') return `${sign}${pairText(0, d, 'pct')[1].replace('%', '')} pts`;
  if (x === 0) return 'was 0';
  const p = d / Math.abs(x) * 100;
  return `${sign}${p < 0.1 ? '<0.1' : p.toLocaleString('en-US', { maximumFractionDigits: p >= 1000 ? 0 : 1, minimumFractionDigits: p >= 1000 ? 0 : 1 })}%`;
}

const rowsOf = (set) => set.objects || (set.objects = set.rows.map((r) => { const o = {}; set.columns.forEach((c, i) => { o[c] = r[i]; }); return o; }));
/** The columns that say something as a total: numbers, and neither the date nor a name of a thing. */
const numeric = (set, time) => set.columns.filter((c, i) => c !== time && !/(^|_)(id|code|year|month|day|week|quarter)$/i.test(c) && set.rows.some((r) => typeof r[i] === 'number') && set.rows.every((r) => r[i] === null || typeof r[i] === 'number'));

/**
 * A, B: { spec, sets: [{ name, columns, rows }], readAt (ms) } · changes: diff(a, b)
 * → { basis: 'metrics' | 'columns', rows: [touched differences], other: [differences nobody asked for], same, added, removed, notes, readAt: [a, b] }
 */
function numbers(A, B, changes) {
  const out = { basis: 'metrics', rows: [], other: [], same: 0, added: [], removed: [], notes: [], readAt: [A.readAt || 0, B.readAt || 0], more: 0 };
  if (changes.some((c) => ['page-code', 'file', 'page-kind'].includes(c.kind))) out.notes.push('The code of the page or of a query changed. These figures come from the data and the declared metrics, not from what the page draws.');
  if (!A.sets.length || !B.sets.length) { out.none = `${!A.sets.length ? 'The published report' : 'This draft'} has no data inside its file.`; return out; }
  const listed = (S) => ((S.spec.model || {}).metrics || []), qs = (S, l) => listOf(S.spec.queries).find((q) => q.label === l) || {};
  const setOf = (S, l) => S.sets.find((s) => s.name === l);
  const items = [];                               // { key, name, format, query, a: rows → number, b, touched }
  // Something without a name of its own, code, or another range of dates may touch every number.
  const all = changes.some((c) => ['other', 'file', 'page-kind', 'period', 'rls'].includes(c.kind));
  const touchedQuery = (l) => all || changes.some((c) => c.query === l && c.level === 'second');
  if (listed(A).length && listed(B).length) {
    const ca = compiled(A.spec), cb = compiled(B.spec), ids = new Set(listed(A).map((m) => m.id)), cols = [(A.spec.model || {}).columns || {}, (B.spec.model || {}).columns || {}];
    const needs = (c, id) => { try { return c.columns(id); } catch { return null; } };
    listed(A).filter((m) => !listed(B).some((x) => x.id === m.id)).forEach((m) => out.removed.push({ id: m.id, name: m.name }));
    for (const m of listed(B)) {
      if (!ids.has(m.id)) { out.added.push({ id: m.id, name: m.name, format: m.format || 'number' }); continue; }
      const na = needs(ca, m.id), nb = needs(cb, m.id), where = [];
      if (!na || !nb) { out.notes.push(`${m.name}: the formula could not be calculated.`); continue; }
      const not = [...new Set(na.flatMap((c) => (cols[0][c] || {}).notAcross || []).concat(nb.flatMap((c) => (cols[1][c] || {}).notAcross || [])))];
      for (const sb of B.sets) {
        const sa = setOf(A, sb.name);
        if (!sa || !na.every((c) => sa.columns.includes(c)) || !nb.every((c) => sb.columns.includes(c))) continue;
        where.push({ query: sb.name, sa, sb, split: not.filter((c) => sa.columns.includes(c) && sb.columns.includes(c)) });
      }
      if (!where.length) { out.notes.push(`${m.name}: no query returns its columns in both versions.`); continue; }
      // A number that may not be added across a column is read from a query without that column when there is one.
      const whole = where.filter((w) => !w.split.length), used = whole.length ? whole : where;
      const formula = changes.some((c) => c.kind === 'formula' && c.metric === m.id);
      used.forEach((w) => items.push(Object.assign(w, { id: m.id, name: m.name, format: m.format || 'number', several: used.length > 1, touched: formula || touchedQuery(w.query), skip: [...na, ...nb],
        fa: (rows) => ca.value(m.id, rows), fb: (rows) => cb.value(m.id, rows) })));
    }
  } else {
    out.basis = 'columns';
    for (const sb of B.sets) {
      const sa = setOf(A, sb.name); if (!sa) continue;
      const both = numeric(sb, qs(B, sb.name).time), was = numeric(sa, qs(A, sb.name).time);
      was.filter((c) => !both.includes(c)).forEach((c) => out.removed.push({ id: c, name: c, query: sb.name })); both.filter((c) => !was.includes(c)).forEach((c) => out.added.push({ id: c, name: c, query: sb.name, format: 'number' }));
      both.filter((c) => was.includes(c)).forEach((c) => { const sum = (rows) => E.agg(rows, c, 'sum'); items.push({ id: c, name: c, query: sb.name, sa, sb, split: [], several: true, format: 'number', touched: touchedQuery(sb.name), skip: [c], fa: sum, fb: sum }); });
    }
    if (!items.length) { out.none = 'The report declares no metrics, and its queries have no column of numbers in common.'; return out; }
  }

  const cut = new Map();                          // query → the rows of both sides, by period
  const periodsOf = (it) => {
    if (cut.has(it.query)) return cut.get(it.query);
    const ta = qs(A, it.query).time, tb = qs(B, it.query).time, ra = rowsOf(it.sa), rb = rowsOf(it.sb); let v;
    const da = ta ? ra.map((r) => isoDay(r[ta])) : [], db = tb ? rb.map((r) => isoDay(r[tb])) : [], ok = da.some(Boolean) && db.some(Boolean);
    if (!ok) v = { list: [{ text: '', a: ra, b: rb }], time: '' };
    else {
      const g = [grainOf(da.filter(Boolean)), grainOf(db.filter(Boolean))], monthly = [da, db].map((d) => d.every((x) => !x || x.endsWith('-01')));
      // one side already says months: read the other one by month too, or its last days would count as «not on both sides»
      const mixed = monthly[0] !== monthly[1], grain = g[0] === g[1] ? g[0] : 'month';
      if (mixed && grain === 'month') [da, db].forEach((d) => d.forEach((x, i) => { if (x) d[i] = startOf(x, 'month'); }));
      const span = (d) => d.filter(Boolean).reduce((x, k) => [k < x[0] ? k : x[0], k > x[1] ? k : x[1]], ['9999', '0000']);
      const [fa, la] = span(da), [fb, lb] = span(db), from = fa > fb ? fa : fb, to = la < lb ? la : lb;
      if (from > to) v = { list: [], time: tb, why: `query ${it.query}: the two versions have no dates in common` };
      else {
        const fine = grain === 'month' && !mixed && !monthly[0], groups = new Map();
        const put = (rows, days, side) => rows.forEach((r, i) => { const d = days[i]; if (!d || d < from || d > to) return; const k = startOf(d, grain); if (!groups.has(k)) groups.set(k, { k, a: [], b: [] }); groups.get(k)[side].push(r); });
        put(ra, da, 'a'); put(rb, db, 'b');
        const until = Math.min(A.readAt || Date.now(), B.readAt || Date.now()), list = [...groups.values()].sort((x, y) => (x.k < y.k ? 1 : -1));
        list.forEach((p) => {                    // a month that only one side has completely is compared on the days both have
          const part = fine && ((p.k < from && fa !== fb) || (endOf(p.k, grain) > to && la !== lb));
          p.done = !part && ms(endOf(p.k, grain)) + DAY <= until && !(fine && p.k < from && list.length > 1);
          p.text = periodText(p.k, grain) + (part ? ' (the days both have)' : '');
        });
        const i = list.findIndex((p) => p.done); if (i > 0) list.unshift(list.splice(i, 1)[0]);           // the latest complete one first
        if (i < 0) list.forEach((p) => { if (!p.text.endsWith(')')) p.text += ' (to date)'; });
        v = { list, time: tb };
      }
    }
    cut.set(it.query, v); return v;
  };
  const groupBy = (rows, c) => { const g = new Map(); rows.forEach((r) => { const k = r[c] === null || r[c] === undefined ? '' : String(r[c]); if (!g.has(k)) g.set(k, []); g.get(k).push(r); }); return g; };
  const found = [];
  for (const it of items) {
    const P = periodsOf(it);
    if (P.why && !out.notes.includes(P.why)) out.notes.push(P.why);
    if (!P.list.length) continue;
    const at = P.list.map((p) => {
      if (!it.split.length) return { p, x: it.fa(p.a), y: it.fb(p.b), slice: '' };
      const c = it.split[0], ga = groupBy(p.a, c), gb = groupBy(p.b, c); let far = null;
      for (const k of [...new Set([...ga.keys(), ...gb.keys()])].slice(0, MAX_SLICES)) { const v = { p, x: it.fa(ga.get(k) || []), y: it.fb(gb.get(k) || []), slice: `${labelOf(B, c)}: ${k || '(empty)'}` }; if (!far || relative(v.x, v.y) > relative(far.x, far.y)) far = v; }
      return far || { p, x: null, y: null, slice: '' };
    });
    const off = at.filter((v) => !equal(v.x, v.y));
    if (!off.length) { found.push({ it, off: null }); continue; }
    const far = off.reduce((x, v) => (relative(v.x, v.y) > relative(x.x, x.y) ? v : x)), show = [at[0]].concat(far !== at[0] ? [far] : []);
    show.forEach((v) => found.push({ it, off: line(it, v, off.length, at.length) }));
  }
  function line(it, v, n, of) {
    const [from, to] = pairText(v.x, v.y, it.format), o = { id: it.id, name: it.name, query: it.several ? it.query : '', period: v.p.text, slice: v.slice, from, to, change: equal(v.x, v.y) ? 'same' : changeText(v.x, v.y, it.format), a: v.x, b: v.y, periods: n, of };
    if (!it.split.length && !equal(v.x, v.y)) { const s = largest(it, v); if (s) o.largest = s; }
    return Object.assign(o, { touched: it.touched });
  }
  /** Where the difference is: the item of one filter or breakdown that moved most. */
  function largest(it, v) {
    let best = null;
    for (const c of dimsOf(B, it.sb)) {
      if (!it.sa.columns.includes(c) || it.skip.includes(c)) continue;
      const ga = groupBy(v.p.a, c), gb = groupBy(v.p.b, c), ks = new Set([...ga.keys(), ...gb.keys()]);
      if (ks.size < 2 || ks.size > MAX_SLICES) continue;
      ks.forEach((k) => { const x = it.fa(ga.get(k) || []), y = it.fb(gb.get(k) || []), d = Math.abs((y || 0) - (x || 0)); if (!equal(x, y) && (!best || d > best.d)) best = { d, x, y, name: k || '(empty)', by: labelOf(B, c) }; });
      if (best) break;                            // the first filter that shows a difference: the way people look at the report
    }
    if (!best) return null;
    const [from, to] = pairText(best.x, best.y, it.format);
    return { name: best.name, by: best.by, from, to, change: changeText(best.x, best.y, it.format) };
  }
  out.same = new Set(found.filter((f) => !f.off && !found.some((g) => g.off && g.it.id === f.it.id && (out.basis === 'metrics' || g.it.query === f.it.query))).map((f) => (out.basis === 'metrics' ? f.it.id : `${f.it.query}|${f.it.id}`))).size;
  const lines = found.filter((f) => f.off).map((f) => f.off);
  out.rows = lines.filter((x) => x.touched).slice(0, SHOWN); out.other = lines.filter((x) => !x.touched).slice(0, SHOWN);
  out.more = lines.length - out.rows.length - out.other.length;
  for (const m of out.added) {                     // a new number: what it says now, nothing to compare with
    if (out.basis !== 'metrics') continue;
    try { const c = compiled(B.spec), need = c.columns(m.id), s = B.sets.find((x) => need.every((n) => x.columns.includes(n))); if (s && !need.some((n) => ((((B.spec.model || {}).columns || {})[n] || {}).notAcross || []).some((x) => s.columns.includes(x)))) { const v = c.value(m.id, rowsOf(s)); if (v !== null) m.value = pairText(v, v, m.format)[0]; } } catch { /* no value to show */ }
  }
  return out;
}
const labelOf = (S, c) => ((((S.spec.model || {}).columns || {})[c] || {}).label) || c;
/** The filters of the page first, then the columns the model calls a filter or a breakdown. */
function dimsOf(S, set) {
  const cols = (S.spec.model || {}).columns || {}, f = listOf((S.spec.page || {}).filters).map((x) => (isObj(x) ? x.by : x)), time = (listOf(S.spec.queries).find((q) => q.label === set.name) || {}).time;
  return [...new Set(f.concat(Object.keys(cols).filter((c) => cols[c].use === 'filter'), Object.keys(cols).filter((c) => cols[c].use === 'breakdown')))].filter((c) => set.columns.includes(c) && c !== time);
}

module.exports = { diff, levelOf, numbers, canonSql, splitPage, pairText, ONE_PERSON };
