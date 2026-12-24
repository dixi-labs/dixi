// The SQL editor: reading a text while it is written (query/sqltext.js), and the Run button (sqlrun.js) through the real server:
// who may run, that nothing but one SELECT runs, that an error names its place, and that a comment at the end does no harm.
//
//   cd app && node --test test/sql-editor.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const X = require('../query/sqltext.js');
const Q = require('../query/sql.js');
const runSql = require('../datasources/sqlrun.js');
const lint = require('../explore/models.js')._lintSql;
const { freePort } = require('./lib/port.js');

const TYPES = ['postgres', 'mysql', 'sqlserver', 'snowflake', 'databricks', 'bigquery', 'dixi'];
const kinds = (sql, type) => X.tokens(sql, type || 'postgres').map((t) => t.k + ':' + t.v);
/** «|» marks the caret. */
const caret = (s) => [s.replace('|', ''), s.indexOf('|')];
const at = (s, type) => { const [sql, pos] = caret(s); return X.complete(sql, pos, type || 'postgres'); };
const names = (list) => list.map((t) => t.alias + '=' + (t.parts ? t.parts.join('.') : '(' + t.cols.join(',') + (t.from.length ? '|' + t.from.map((f) => (f.parts || [f.alias]).join('.')) : '') + ')'));

test('words: the pieces join up to the text again, whatever the dialect and wherever it stops', () => {
  const sql = `WITH a AS (SELECT 'it''s' AS x, "My col", 1.5e3 /* note */ FROM s.t -- end\n) SELECT {{run_date}}, x FROM a WHERE x <> 'open`;
  for (const type of TYPES) for (let n = 0; n <= sql.length; n++) {
    const part = sql.slice(0, n), T = X.tokens(part, type);
    let p = 0;
    for (const t of T) { assert.match(part.slice(p, t.a), /^\s*$/); assert.ok(t.b > t.a); p = t.b; }
    assert.match(part.slice(p), /^\s*$/);
  }
});

test('words: each dialect has its own texts, names and comments', () => {
  assert.deepEqual(kinds('SELECT "a b", \'x\' FROM t'), ['k:SELECT', 'q:a b', 'o:,', "s:'x'", 'k:FROM', 'w:t']);
  assert.deepEqual(kinds('SELECT "a b"', 'mysql'), ['k:SELECT', 's:"a b"']);
  assert.deepEqual(kinds("SELECT 'a\\' , b'", 'mysql'), ['k:SELECT', "s:'a\\' , b'"]);
  assert.deepEqual(kinds("SELECT 'a\\' , b", 'postgres'), ['k:SELECT', "s:'a\\'", 'o:,', 'w:b']);
  assert.deepEqual(kinds("SELECT E'a\\' , b'", 'postgres').at(-1), "s:'a\\' , b'");
  assert.deepEqual(kinds('SELECT [a]]b] # x', 'sqlserver'), ['k:SELECT', 'q:a]b', 'w:#', 'w:x']);
  assert.deepEqual(kinds('SELECT 1 # x', 'bigquery').at(-1), 'c:# x');
  assert.deepEqual(kinds('SELECT 1--1', 'mysql'), ['k:SELECT', 'n:1', 'o:-', 'o:-', 'n:1']);
  assert.deepEqual(kinds('SELECT $$ it\'s $$', 'postgres').at(-1), "s:$$ it's $$");
  assert.deepEqual(kinds('SELECT s.order, 2.5', 'postgres'), ['k:SELECT', 'w:s', 'o:.', 'w:order', 'o:,', 'n:2.5'], 'a name after a dot is no keyword');
  assert.equal(X.tokens('/* a /* b */ c */ d', 'postgres').length, 2, 'comments nest there');
});

test('names are quoted like the server quotes them, and only when they must be', () => {
  for (const t of TYPES) for (const n of ['net sales', 'Order', 'a-b']) assert.equal(X.quoteName(t, n), Q.qId(t, n), t + ' ' + n);
  assert.equal(X.quoteName('postgres', 'region'), 'region'); assert.equal(X.quoteName('postgres', 'Region'), '"Region"', 'Postgres would read region');
  assert.equal(X.quoteName('snowflake', 'REGION'), 'REGION'); assert.equal(X.quoteName('snowflake', 'region'), '"region"');
  assert.equal(X.quoteName('postgres', 'user'), '"user"', 'user is the person signed in to Postgres');
});

test('aliases: the tables a column may come from', () => {
  assert.deepEqual(names(at('SELECT s.| FROM shop.sales s JOIN shop.stores AS st ON s.store = st.id').tables), ['s=shop.sales', 'st=shop.stores']);
  assert.deepEqual(names(at('SELECT | FROM sales, "Big Stores" b WHERE 1 = 1').tables), ['sales=sales', 'b=Big Stores']);
  assert.deepEqual(names(at('SELECT SUM(s.| FROM sales s').tables), ['s=sales'], 'a bracket not closed yet');
  // Inside WHERE the outer tables are seen too; from outside the inner ones are not.
  assert.deepEqual(names(at('SELECT * FROM a WHERE EXISTS (SELECT 1 FROM b WHERE b.id = |)').tables), ['b=b', 'a=a']);
  assert.deepEqual(names(at('SELECT * FROM a WHERE x IN (SELECT id FROM b) AND |').tables), ['a=a']);
  // The two sides of a UNION do not see each other.
  assert.deepEqual(names(at('SELECT x FROM a UNION ALL SELECT | FROM b').tables), ['b=b']);
  // A WITH part does not see the statement that uses it; its columns are known by name, and through «*» by its table.
  assert.deepEqual(names(at('WITH m AS (SELECT | FROM sales) SELECT 1 FROM m, other').tables), ['sales=sales']);
  assert.deepEqual(names(at('WITH m AS (SELECT s.day, SUM(x) AS total, t.* FROM sales s, tax t) SELECT q.| FROM m q').tables), ['q=(day,total|tax)']);
  assert.deepEqual(names(at('SELECT | FROM (SELECT a, b + 1 c FROM t) d').tables), ['d=(a,c)']);
  assert.deepEqual(names(at('WITH RECURSIVE r AS (SELECT * FROM r) SELECT | FROM r').tables).length, 1, 'a part that names itself ends');
  assert.deepEqual(at('SELECT | FROM `my-proj.shop.sales` s', 'bigquery').tables[0].parts, ['my-proj', 'shop', 'sales']);
  assert.deepEqual(at('SELECT | FROM my-proj.shop.sales s', 'bigquery').tables[0].parts, ['my-proj', 'shop', 'sales']);
  assert.deepEqual(names(at('SELECT EXTRACT(YEAR FROM day), | FROM sales').tables), ['sales=sales']);
});

test('what may come next: tables after FROM, columns elsewhere, nothing inside a text, a comment or a new name', () => {
  const k = (s, type) => { const c = at(s, type); return c && [c.kind, c.path.join('.'), c.word].join('/'); };
  assert.equal(k('SELECT * FROM sa|'), 'table//sa');
  assert.equal(k('SELECT * FROM a, |'), 'table//');
  assert.equal(k('SELECT a, | FROM t'), 'column//');
  assert.equal(k('SELECT * FROM shop.sa|'), 'table/shop/sa');
  assert.equal(k('SELECT * FROM main.shop.|', 'databricks'), 'table/main.shop/');
  assert.equal(k('SELECT s.re| FROM sales s'), 'column/s/re');
  assert.equal(k('SELECT * FROM sales WH|'), 'keyword//WH');
  assert.equal(k('SELECT * FROM t ORDER BY a, |'), 'column//');
  for (const s of ["SELECT 'a|b'", "SELECT 'a|", '-- FROM |', '/* a| */', 'SELECT 12|', 'SELECT a AS to|']) assert.equal(k(s), null, s);
  const c = at('SELECT re|gion FROM sales'); assert.deepEqual([c.from, c.to], [7, 13], 'the whole word is replaced');
  const q = at('SELECT "re| FROM sales'); assert.deepEqual([q.word, q.from, q.to], ['re', 7, 10], 'an open quotation mark does not eat the rest');
  assert.deepEqual(at('WITH m AS (SELECT 1 AS x) SELECT * FROM |').names, ['m']);
});

test('which table a name means, and the order of the suggestions', () => {
  assert.deepEqual(X.locate(['sales'], ['main'], 'dixi'), { schema: 'main', table: 'sales' });
  assert.deepEqual(X.locate(['sales'], ['hr', 'public'], 'postgres'), { schema: 'public', table: 'sales' });
  assert.equal(X.locate(['sales'], ['a', 'b'], 'mysql'), null, 'no guess');
  assert.deepEqual(X.locate(['SHOP', 'sales'], ['main.shop', 'main.hr'], 'databricks'), { schema: 'main.shop', table: 'sales' });
  assert.equal(X.locate(['shop', 'sales'], ['a.shop', 'b.shop'], 'databricks'), null, 'two catalogs have it');
  assert.deepEqual(X.locate(['proj', 'shop', 'sales'], ['shop'], 'bigquery'), { schema: 'shop', table: 'sales' });
  const it = (kind, ...n) => n.map((name) => ({ name, kind }));
  assert.deepEqual(X.rank(it('column', 'resale', 'net_sales', 'sales_day', 'cost'), 'sal').map((x) => x.name), ['sales_day', 'net_sales', 'resale']);
});

test('brackets, indent and comments', () => {
  assert.deepEqual(X.bracketAt("SELECT f(')', (1))", 'postgres', 8), { a: 8, b: 17 }, 'a bracket inside a text does not count');
  assert.deepEqual(X.bracketAt('SELECT (1', 'postgres', 7), { a: 7, b: -1 });
  assert.equal(X.bracketAt('SELECT 1', 'postgres', 3), null);
  const edit = (f, s, ...more) => { const a = s.indexOf('<'), b = s.indexOf('>') - 1, t = s.replace(/[<>]/g, ''), r = f(t, a, b, ...more), o = t.slice(0, r.from) + r.text + t.slice(r.to); return o.slice(0, r.a) + '<' + o.slice(r.a, r.b) + '>' + o.slice(r.b); };
  assert.equal(edit(X.indent, 'a\n<b\nc>\nd', false), 'a\n<  b\n  c>\nd');
  assert.equal(edit(X.indent, 'a\n<  b\n c\n>d', true), 'a\n<b\nc\n>d', 'the line under the selection stays');
  assert.equal(edit(X.comment, '  a\n  <>b'), '  a\n  -- <>b');
  assert.equal(edit(X.comment, '<  a\n\n    b>'), '<  -- a\n\n  --   b>');
  assert.equal(edit(X.comment, '<  -- a\n\n  --   b>'), '<  a\n\n    b>');
  assert.equal(edit(X.comment, '-<>- a'), '<>a');
});

test('the statement without what stands behind it: a comment at the end does not swallow the bracket put after it', () => {
  assert.equal(X.body(' SELECT 1 ; -- done\n', 'postgres'), 'SELECT 1');
  assert.equal(X.body("SELECT '--;'", 'postgres'), "SELECT '--;'");
  assert.equal(X.body('SELECT a FROM t', 'dixi'), 'SELECT a FROM t');
  const sql = Q.compileView('dixi', {}, { source: { kind: 'sql', sql: 'SELECT a FROM t -- all of them' }, columns: [{ name: 'a', label: 'A', type: 'number', role: 'measure' }] }, { measures: [{ fn: 'count' }] }, {}).sql;
  assert.ok(sql.includes('(SELECT a FROM t) dixi_m'), sql);
});

test('one read statement: read like the engine reads it, not like it looks', () => {
  const words = /\b(drop|delete|into)\b/i, no = (sql, type) => (X.guard(sql, type || 'postgres', words) || {}).message;
  assert.equal(no("SELECT 'drop; delete' -- drop"), undefined);
  assert.equal(no('SELECT 1; -- done'), undefined);
  assert.match(no('SELECT 1; SELECT 2'), /Only one SQL statement/);
  // In MySQL and BigQuery the text ends later than it looks: what follows is SQL.
  for (const t of ['mysql', 'bigquery', 'databricks', 'snowflake']) {
    assert.match(no("SELECT '\\''; DROP TABLE x --'", t), /Only one SQL statement/, t);
    assert.match(no("SELECT '\\'' DROP TABLE x --'", t), /"DROP" is not allowed/, t);
  }
  assert.match(no("SELECT 1 # '\n; DROP TABLE x -- '", 'bigquery'), /Only one/);
  assert.match(no("SELECT $$'$$; DROP TABLE x; SELECT $$'$$"), /Only one/);
  assert.match(no("SELECT 1 /*! INTO OUTFILE 'x' */", 'mysql'), /not allowed/);
  assert.match(no('SELECT 1) x; SELECT (1'), /no opening bracket/);
  assert.match(X.unfinished('SELECT (1', 'postgres').message, /bracket is not closed/);
  assert.match(X.unfinished("SELECT 'a", 'postgres').message, /quotation mark/);
});

test('where a text ends is decided by the engine: nothing hides behind a sign it reads differently', () => {
  const words = /\b(delete|into)\b/i, seen = (type, sql) => assert.ok(X.guard(sql, type, words), type + ' ' + sql), fine = (type, sql) => assert.equal(X.guard(sql, type, words) || X.unfinished(sql, type), null, type + ' ' + sql);
  const BAD = { postgres: [
    "SELECT $a1$ ' $a1$) x; DELETE FROM t; SELECT $a1$ ' $a1$", "SELECT $é$ ' $é$) x; DELETE FROM t; SELECT $é$ ' $é$", "SELECT $_ü9$ ' $_ü9$; DELETE FROM t --'",
    'SELECT 1 AS 😀$a$; DELETE FROM t; SELECT 1 AS 😀$a$', 'SELECT 1 AS \u00a0$a$; DELETE FROM t; SELECT 1 AS \u00a0$a$', "SELECT 1 #$a$ ' $a$; DELETE FROM t --'",       // letters to Postgres, and a sign that is none
    "SELECT E'a'\n'\\' '; DELETE FROM t --'", "SELECT E'a' -- c\n '\\' '; DELETE FROM t --'", "SELECT 1 -- x\r; DELETE FROM t"],
  mysql: ["SELECT a# '\nINTO OUTFILE '/x'", "SELECT 1 --\u00a01 INTO OUTFILE 'x'", "SELECT 1 --\u0001'\nINTO OUTFILE '/x'", "SELECT /*+ X(' */ ') */ 1 INTO OUTFILE '/x'"],
  bigquery: ["SELECT '''a\\'''' AS a) x; DELETE FROM d.t; SELECT * FROM (SELECT '''b\\'''' AS a", 'SELECT """a\\"""" ; DELETE FROM t; SELECT """"""', "SELECT r'''a\\'''' ; DELETE FROM t --'''", "SELECT rb'a\\' ' ; DELETE FROM t --'",
    "SELECT 'a''''b' '''; DELETE FROM t -- '''", "SELECT `a\\`` ; DELETE FROM t --`", "SELECT a# '\n; DELETE FROM t --'"],
  databricks: ["SELECT r'\\' ; DELETE FROM t --'", "SELECT r'x''\\' ' ; DELETE FROM t --'", 'SELECT R"\\" ; DELETE FROM t --"', "SELECT 1 -- \\\n '\n; DELETE FROM t --'", "SELECT 1 /* /* */ ' */ ; DELETE FROM t --'", "SELECT /*+ H(' */ ') */ 1; DELETE FROM t --'"],
  snowflake: ["SELECT $$ ' $$ ; DELETE FROM t --'", 'SELECT $a$; DELETE FROM t; SELECT $a$', "SELECT $1$$ ' $$ ; DELETE FROM t --'"] };
  for (const [type, list] of Object.entries(BAD)) list.forEach((sql) => seen(type, sql));
  const GOOD = { postgres: ["SELECT $a1$ it's; $a1$, $1, a$b FROM t", 'SELECT "é", café FROM t', "SELECT E'a'\n'\\'' AS x", 'SELECT 1 -- x\r\n, 2'], mysql: ["SELECT @a, a$b, 1--1 FROM t # it's", 'SELECT /*+ NO_MERGE(t) */ 1 FROM t'],
    bigquery: ["SELECT '''it's \\''' ; ''' AS a, r'\\d;', b\"x;\", `a-b.c`"], databricks: ["SELECT r'\\(', r\"C:\\\", 'it\\'s;' -- it's", 'SELECT /*+ BROADCAST(t) */ 1 FROM t'], snowflake: ["SELECT $$it's;$$, $1, t.$2, a$b, $v FROM t"] };
  for (const [type, list] of Object.entries(GOOD)) list.forEach((sql) => fine(type, sql));
});

test('functions that reach files or other systems, or hold up the database, are refused by name; a column of that name is not', () => {
  const no = (type, sql) => (X.guard(sql, type, /\binto\b/i) || {}).message || '';
  const CALLS = { postgres: 'pg_read_file pg_read_binary_file pg_ls_dir pg_ls_waldir pg_stat_file dblink dblink_exec lo_import lo_export pg_sleep pg_sleep_for pg_terminate_backend query_to_xml set_config', mysql: 'LOAD_FILE sleep BENCHMARK',
    sqlserver: 'OPENROWSET OpenQuery OPENDATASOURCE xp_cmdshell xp_dirtree', dixi: 'load_extension readfile writefile' };
  for (const [type, list] of Object.entries(CALLS)) for (const f of list.split(' ')) {
    for (const call of [f + "('x')", f + " /* c */ ('x')", 'a.' + f + "\n('x')", X.quoteName(type, 'a b').replace('a b', f) + "('x')"]) assert.ok(no(type, 'SELECT ' + call).startsWith('The function "' + f + '" is not allowed'), type + ' ' + call);
    for (const sql of [`SELECT ${f}, t.${f} FROM t`, `SELECT '${f}(1)' -- ${f}(1)`, `SELECT my_${f}(1)`, `SELECT x IN (1), ${f} AS b FROM t`]) assert.equal(no(type, sql), '', type + ' ' + sql);
  }
  assert.match(no('postgres', 'SELECT U&"pg_read\\005ffile"(\'x\')'), /not allowed/, 'a name spelled with numbers');
  assert.equal(no('databricks', 'SELECT sleep(1)'), '', 'a function of somebody else');
  for (const type of ['postgres', 'dixi']) assert.throws(() => lint("SELECT 'a FROM t", type), /not closed/, 'Load columns and Save ask this');
  assert.throws(() => lint('SELECT (1 FROM t', 'postgres'), (e) => /not closed/.test(e.message) && e.at === 7);
});

test('names of the SELECT list: offered where the engine knows them, and as the engine keeps them', () => {
  const g = (s, type) => at(s, type || 'mysql').given;
  const list = "SELECT DATE_FORMAT(d,'%m') AS month, SUM(v) total, store, s.region, a + b, CASE WHEN a THEN 1 END Big, COUNT(*) FROM sales s ";
  assert.deepEqual(g(list + 'GROUP BY |'), ['month', 'total', 'Big']); assert.deepEqual(g(list + 'ORDER BY to|'), ['month', 'total', 'Big']);
  assert.deepEqual(g(list + 'WHERE |'), []); assert.deepEqual(g(list + 'GROUP BY |', 'sqlserver'), []); assert.deepEqual(g(list + 'HAVING |', 'postgres'), []);
  assert.deepEqual(g(list + 'ORDER BY |', 'postgres'), ['month', 'total', 'big']); assert.deepEqual(g('SELECT 1 AS "Big", 2 AS b FROM t ORDER BY |', 'snowflake'), ['Big', 'B']);
  assert.deepEqual(g('WITH m AS (SELECT 1 AS x FROM t) SELECT x AS y FROM m ORDER BY |'), ['y']); assert.deepEqual(g('SELECT 1 AS x FROM t WHERE a IN (SELECT b AS z FROM u ORDER BY |)'), ['z']);
  assert.deepEqual(at('SELECT | FROM sales S').tables[0].alias, 's'); assert.deepEqual(at('WITH m AS (SELECT 1 AS x) SELECT * FROM |', 'snowflake').names, ['M']);
});

/** The editor on a page made of nothing but what it touches: enough to press keys. */
function editor(type, tables) {
  const el = () => { const kept = {}, on = {}, o = { style: {}, children: [], classList: { toggle() {} }, offsetWidth: 0, offsetHeight: 0, clientHeight: 100, clientWidth: 500, scrollTop: 0, scrollLeft: 0, innerHTML: '', on,
    setAttribute() {}, removeAttribute() {}, after() {}, remove() {}, scrollIntoView() {}, insertBefore() {}, appendChild(x) { x.parentNode = o; return x; }, addEventListener: (n, f) => { (on[n] = on[n] || []).push(f); },
    dispatchEvent: (e) => { (on[e.type] || []).forEach((f) => f(e)); }, querySelector: (q) => kept[q] || (kept[q] = el()), getBoundingClientRect: () => ({ top: 0, left: 0, right: 0 }) };
  for (const k of ['firstChild', 'lastChild']) Object.defineProperty(o, k, { get: () => o.querySelector(k) }); return o; };
  const ta = Object.assign(el(), { value: '', selectionStart: 0, selectionEnd: 0, focus() {}, setSelectionRange(a, b) { ta.selectionStart = a; ta.selectionEnd = b; }, setRangeText(t, a, b) { ta.value = ta.value.slice(0, a) + t + ta.value.slice(b); } });
  ta.parentNode = el(); el.pops = [];
  const document = { createElement: () => { const x = el(); x.children = Array.from({ length: 60 }, el); return x; }, head: el(), getElementById: () => null, querySelector: () => null, activeElement: ta, execCommand: () => false,
    createRange: () => ({ setStart() {}, setEnd() {}, getBoundingClientRect: () => ({ right: 0 }) }), createTreeWalker: () => ({ nextNode: () => null }) };
  const window = { DixiSqlText: X, innerHeight: 1000 };
  const fetch = async (u, o) => { const b = JSON.parse(o.body), j = /schemas/.test(u) ? { schemas: ['main'] } : /tables/.test(u) ? { tables: Object.keys(tables).map((name) => ({ name })) } : { columns: tables[b.table].map((name) => ({ name, type: 'string' })) }; return { ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) }; };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'datasources', 'sql-editor.client.js'), 'utf8'), { window, document, navigator: { platform: 'Win32' }, fetch, NodeFilter: {}, Event: class { constructor(t) { this.type = t; } }, setTimeout, console, location: { pathname: '/' } });
  window.DIXI_SQL.attach(ta, { conn: () => 'c', type: () => type });
  const key = (k) => { let own = false; ta.dispatchEvent({ type: 'keydown', key: k, code: k, preventDefault() { own = true; }, stopPropagation() {} }); if (own) return; if (k === 'Enter') write('\n'); };
  const write = (t) => { const p = ta.selectionStart; ta.value = ta.value.slice(0, p) + t + ta.value.slice(p); ta.selectionStart = ta.selectionEnd = p + t.length; ta.dispatchEvent({ type: 'input', data: t }); };
  return { type: async (s) => { for (const c of s) { write(c); await new Promise((r) => setImmediate(r)); } await new Promise((r) => setTimeout(r, 20)); }, key, text: () => ta.value };
}
test('Enter never changes a word that is already there; a suggestion is taken with Tab, or with Enter after an arrow key', async () => {
  const T = { sales: ['net_sales', 'store', 'store_id'] }, on = async (type, sql, ...keys) => { const e = editor(type, T); await e.type(sql); keys.forEach(e.key); return e.text(); };
  for (const [type, sql] of [['mysql', "SELECT DATE_FORMAT(d,'%m') AS month, SUM(v) FROM sales GROUP BY month"], ['dixi', 'SELECT store, SUM(v) AS total FROM sales GROUP BY store ORDER BY total'], ['postgres', 'SELECT SUM(v) AS sales FROM sales ORDER BY net'],
    ['postgres', 'SELECT * FROM sal'], ['postgres', 'SELECT sto']]) assert.equal(await on(type, sql, 'Enter'), sql + '\n', sql);
  assert.equal(await on('postgres', 'SELECT * FROM sal', 'Tab'), 'SELECT * FROM sales');
  assert.equal(await on('postgres', 'SELECT * FROM sales ORDER BY net', 'ArrowDown', 'Enter'), 'SELECT * FROM sales ORDER BY net_sales');
  assert.equal(await on('postgres', 'SELECT * FROM sales ORDER BY sto', 'ArrowDown', 'ArrowDown', 'Enter'), 'SELECT * FROM sales ORDER BY store_id');
  assert.equal(await on('postgres', 'SELECT SUM(v) AS revenue FROM sales ORDER BY rev', 'Tab'), 'SELECT SUM(v) AS revenue FROM sales ORDER BY revenue');
  const e = editor('postgres', T); await e.type('SELECT * FROM sales ORDER BY s'); e.key('ArrowDown'); await e.type('t'); e.key('Enter');
  assert.equal(e.text(), 'SELECT * FROM sales ORDER BY st\n', 'the next letter forgets the choice');
});

test('«Create model and explore» that fails changes nothing on the page: a later Save stores the whole text', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'explore', 'models.client.js'), 'utf8'), a = src.indexOf('  function fromRun('), b = src.indexOf('  function saveModel(');
  assert.ok(a > 0 && b > a);
  const S = { edit: { isNew: true, model: { name: '', source: { conn: 'dixi', kind: 'sql', sql: 'SELECT a FROM shop_sales; SELECT 2' }, columns: [], joins: [] } } }, before = JSON.stringify(S.edit), sent = [], opened = []; let fail = true;
  const post = async (p, body) => { sent.push(JSON.parse(JSON.stringify(body.model))); if (fail) throw new Error('no'); return { model: { id: 'm1' } }; };
  const fromRun = new Function('S', 'window', 'post', 'nameOf', 'OPTS', 'FACTS', 'var BENCH;' + src.slice(a, b) + ';return fromRun;')(S, { DixiSqlText: X }, post, (n) => n, { open: (id) => opened.push(id) }, { out: () => [] });
  await assert.rejects(fromRun('SELECT a FROM shop_sales', true, 'dixi').go(), /no/);
  assert.equal(JSON.stringify(S.edit), before); assert.equal(sent[0].source.sql, 'SELECT a FROM shop_sales'); assert.equal(sent[0].name, 'shop_sales (SQL)');
  fail = false; await fromRun('SELECT a FROM shop_sales', true, 'dixi').go(); assert.equal(S.edit, null); assert.deepEqual(opened, ['m1']);
});

test('an error of the database is told with its place, for every form the databases use', () => {
  const sql = 'SELECT a,\n  bb FORM t', B = 'SELECT * FROM (', form = sql.indexOf('FORM');
  const e = (err, type) => X.errorAt(err, sql, B, type);
  assert.equal(e({ error: 'syntax error at or near "FORM"', position: B.length + form + 1 }, 'postgres').at, form);
  assert.deepEqual(e({ error: 'BigQuery: HTTP 400 — Syntax error: Expected ) at [2:6]' }, 'bigquery'), { message: 'BigQuery: HTTP 400 — Syntax error: Expected )', at: form });
  assert.deepEqual(e({ error: "Databricks: FAILED — Syntax error at or near 'FORM'. (line 2, pos 5)\n\n== SQL ==\nSELECT" }, 'databricks'), { message: "Databricks: FAILED — Syntax error at or near 'FORM'.", at: form });
  assert.equal(e({ error: "SQL compilation error: error line 2 at position 5 invalid identifier 'BB'" }, 'snowflake').at, form);
  assert.equal(e({ error: "You have an error near 'FORM t) dixi_m' at line 2" }, 'mysql').at, sql.indexOf('\n') + 1);
  assert.equal(e({ error: "Incorrect syntax near 'FORM'.", line: 2 }, 'sqlserver').at, sql.indexOf('\n') + 1);
  assert.equal(e({ error: 'near "FORM": syntax error' }, 'dixi').at, form);
  assert.equal(e({ error: 'x at [1:23]' }, 'bigquery').at, 7, 'the first line is moved by what was put before it');
  assert.equal(X.errorAt({ error: 'x (line 2, pos 40)' }, "SELECT a,\n '{{run_date}}' AS d, nope", B, 'databricks').at, 10, 'a date stood there: only the line is sure');
  assert.equal(e({ error: 'No response' }, 'bigquery').at, undefined);
  assert.equal(X.errorAt({ error: 'no such column: a' }, 'SELECT a, a FROM t', B, 'dixi').at, undefined, 'the word stands there twice: no guess');
  assert.equal(X.errorAt({ error: 'x', position: B.length + 13 }, "SELECT '😀', z", B, 'postgres').at, 13, 'letters, not UTF-16 units');
});

// ── through the server ──
const SECRET = 'test-proxy-secret-sql-' + process.pid, ADMIN = 'admin@example.com', MATE = 'mate@example.com', GUEST = 'guest';
let PORT = 0, child = null, work = '', logs = '';
async function call(p, { as = ADMIN, method = 'GET', body, type = 'application/json' } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET }; if (as) headers['x-remote-user'] = as; if (body !== undefined) headers['content-type'] = type;
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const run = (sql, as, conn) => post('/_models/run', { conn: conn || 'dixi', sql }, as);

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-sql-'));
  PORT = await freePort();
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN,
    DIXI_GUEST_USER: GUEST, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', DIXI_EXPLORE_PER_MIN: '40' });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 600; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch (e) { /* not up yet */ }
    if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal((await post('/_datasets/save', { isNew: true, code: 'sales', name: 'Sales', mode: 'replace', columns: [{ name: 'day', type: 'STRING' }, { name: 'region', type: 'STRING' }, { name: 'phone', type: 'STRING' }, { name: 'revenue', type: 'NUMBER' }] })).status, 200);
  let csv = 'day,region,phone,revenue\n'; for (let i = 0; i < 300; i++) csv += `2026-01-${String(1 + (i % 28)).padStart(2, '0')},${i % 2 ? 'North' : 'South'},09${i},${i}\n`;
  const c = await post('/_datasets/check', { code: 'sales', fileName: 's.csv', b64: Buffer.from(csv).toString('base64') });
  assert.equal((await post('/_datasets/commit', { token: c.json.token })).status, 200);
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

test('Run: the first rows, the types a model would get, and whether there are more', async () => {
  const r = await run('SELECT day, region, revenue, NULL AS no_value FROM sales ORDER BY revenue DESC; -- the best first');
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.columns, [{ name: 'day', type: 'date' }, { name: 'region', type: 'string' }, { name: 'revenue', type: 'number' }, { name: 'no_value', type: 'string' }]);
  assert.equal(r.json.rows.length, 200); assert.equal(r.json.truncated, true); assert.equal(r.json.rows[0][2], 299); assert.equal(r.json.ordered, true);
  assert.equal(typeof r.json.ms, 'number');
  const few = await run('SELECT region, SUM(revenue) AS total FROM sales GROUP BY region');
  assert.equal(few.json.truncated, false); assert.deepEqual(few.json.rows.sort(), [['North', 22500], ['South', 22350]]);
  const none = await run("SELECT region FROM sales WHERE region = 'East'");
  assert.deepEqual([none.status, none.json.rows, none.json.columns.map((c) => c.name)], [200, [], ['region']]);
  assert.equal((await run("SELECT printf('%2000s', 'x') AS long")).json.rows[0][0].length, 1001, 'a long text is cut, with …');
});

test('Run: who may define a model on the connection may run, nobody else', async () => {
  for (const [who, code] of [[MATE, 403], [GUEST, 403], [null, 401]]) { const r = await run('SELECT revenue FROM sales', who); assert.equal(r.status, code, String(who) + ' ' + r.text); assert.ok(!/299|rows/.test(r.text)); }
  assert.equal((await run('SELECT 1 AS x', ADMIN, 'no-such')).status, 422);
  assert.equal((await run('SELECT 1 AS x', ADMIN, 'report:daily')).status, 422);
  assert.equal((await call('/_models/run')).status, 405);
  assert.equal((await call('/_models/run', { method: 'POST', body: { conn: 'dixi', sql: 'SELECT 1 AS x' }, type: 'text/plain' })).status, 415);
});

test('Run: one SELECT and nothing else; an error names its place', async () => {
  const bad = async (sql, re, at) => { const r = await run(sql); assert.equal(r.status, 422, sql + ' → ' + r.text); assert.match(r.json.error, re); if (at !== undefined) assert.equal(r.json.at, at, sql); };
  await bad('', /Enter the SELECT/);
  await bad('DELETE FROM sales', /Only a SELECT/);
  await bad('SELECT 1 AS x; DROP TABLE sales', /Only one SQL statement/, 15);
  await bad('WITH a AS (DELETE FROM sales RETURNING 1) SELECT * FROM a', /"DELETE" is not allowed/, 11);
  await bad('SELECT 1 AS x) y, (SELECT 2 AS z', /no opening bracket/, 13);
  await bad("SELECT 'a FROM sales", /not closed/, 7);
  await bad("SELECT load_extension('x') AS x", /The function "load_extension" is not allowed/, 7);
  const open = await post('/_models/discover', { conn: 'dixi', kind: 'sql', sql: "SELECT region FROM sales WHERE region = 'x" }); assert.equal(open.status, 422, open.text); assert.match(open.json.error, /quotation mark is not closed/);
  await bad('SELECT region,\n       revenu\nFROM sales', /no such column: revenu/, 22);
  await bad('SELECT 1 AS x ' + '-'.repeat(20001), /20,000/);
  assert.equal((await run('SELECT COUNT(*) AS n FROM sales')).json.rows[0][0], 300, 'the table is untouched');
});

test('Run: a connection that is not shared, two columns with one name, and where the limit stands', async () => {
  const asked = [], d = (type, answer, use) => ({ lint: () => {}, typesOf: () => [], connectors: { canUse: () => use !== false, isSql: () => true, typeOf: () => type },
    explore: { appendLog: () => {}, run: async (conn, sql) => { asked.push(sql); return answer; } } });
  const none = { ok: true, columns: [], rows: [] }, go = (type, sql, answer, use) => runSql(d(type, answer || none, use), { email: 'e@example.com' }, { conn: 'c', sql });
  await assert.rejects(go('postgres', 'SELECT 1', null, false), /not shared with you/); assert.equal(asked.length, 0, 'nothing was asked');
  await assert.rejects(go('postgres', 'SELECT 1', { ok: true, columns: [{ name: 'id' }, { name: 'ID' }], rows: [{ id: 1 }] }), /Two columns are named "ID"/);
  await assert.rejects(go('postgres', '\n SELECT bad', { ok: false, error: 'no', position: 'SELECT * FROM (SELECT '.length + 1 }), (e) => e.at === 9);
  await assert.rejects(go('sqlserver', 'SELECT a\nb', { ok: false, error: 'no', line: 2 }), (e) => e.at === 9);
  asked.length = 0;
  await go('bigquery', 'SELECT a FROM t ORDER BY a -- x'); await go('bigquery', 'SELECT a FROM t ORDER BY a LIMIT 5;'); await go('sqlserver', 'SELECT TOP 5 a FROM t ORDER BY a'); await go('mysql', 'SELECT ROW_NUMBER() OVER (ORDER BY a) n FROM t');
  assert.deepEqual(asked, ['SELECT * FROM (SELECT a FROM t ORDER BY a LIMIT 201) dixi_m LIMIT 201', 'SELECT * FROM (SELECT a FROM t ORDER BY a LIMIT 5) dixi_m LIMIT 201',
    'SELECT TOP 201 * FROM (SELECT TOP 5 a FROM t ORDER BY a) dixi_m', 'SELECT * FROM (SELECT ROW_NUMBER() OVER (ORDER BY a) n FROM t) dixi_m LIMIT 201']);
});

test('a model whose SELECT ends with a comment works, and hides personal data although Run was free to show it', async () => {
  const s = await post('/_models/save', { model: { name: 'From SQL', source: { conn: 'dixi', kind: 'sql', sql: 'SELECT day, region, phone, revenue FROM sales -- all rows' }, columns: [] } });
  assert.equal(s.status, 200, s.text);
  const m = s.json.model, col = Object.fromEntries(m.columns.map((c) => [c.name, c]));
  assert.equal(col.phone.hidden, true); assert.equal(col.revenue.role, 'measure'); assert.equal(col.day.type, 'date'); assert.deepEqual(m.build, []);
  const r = await post('/_models/query', { id: m.id, spec: { dims: [{ col: 'region' }], measures: [{ col: 'revenue', fn: 'sum' }] } });
  assert.deepEqual(r.json.rows, [['North', 22500], ['South', 22350]]);
  assert.equal((await call('/_models/get?id=' + m.id, { as: MATE })).status, 404, 'nobody else sees it before it is shared');
});

test('Run counts towards the queries a person may start in a minute', async () => {
  let last = null; for (let i = 0; i < 45; i++) { last = await run('SELEC'); if (last.status === 429) break; }
  assert.equal(last.status, 429); assert.match(last.json.error, /Query limit reached/);
});
