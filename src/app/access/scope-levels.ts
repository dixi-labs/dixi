// scope-levels.ts — «Belongs to»: one dimension rolls up into another (store → region → country), for row-level security
// (the row-level security v2 design notes §3.2). A person who may see region = North then sees every store of North, in reports that
// limit rows by store, without one row per store.
//
// Rules that must not be loosened:
//   • Access goes DOWN only: a grant on a store never opens the total of its region.
//   • A value has one parent. Two parents = a mistake in the list, never a guess.
//   • The list comes from an admin (pasted, a file, or a query on the customer's database). Never from the data of a report: a
//     package must not be able to decide who sees what.
//   • A list from the database that shrinks below half or grows above three times waits for an admin, like the table itself.

import type { Dict } from '../types/core.js';
import crypto = require('node:crypto');
import { same } from '../lib/samevalue.js';

const MAX_ROWS = 50000, MAX_DEPTH = 6, MAX_VALUE = 200;

/** h = what scopes.js lends: { q, tx, meta, log, key, mail, bad, readDim, readSync, ask, suspicious, closeFree(keys, by), dims(), changed(keys), readFile, TZ } */
export = function levels(h: Dict) {
  const { q, tx, meta, log, key, bad } = h;
  const pending = new Map();        // token → a checked list that waits for «Save»
  const running = new Set<any>();
  let memo: any = null;

  const SQL = `CREATE TABLE IF NOT EXISTS level (dkey TEXT NOT NULL, value TEXT NOT NULL, pvalue TEXT NOT NULL, PRIMARY KEY (dkey, value)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS level_parent ON level (dkey, pvalue);`;
  const all = () => memo || (memo = meta('levels') || {});
  function save(d: string, o: any) { const m = Object.assign({}, all()); if (o) m[d] = Object.assign({}, m[d], o); else delete m[d]; meta('levels', m); memo = m; return m[d]; }
  const get = (d: string) => all()[key(d)] || null;

  /** The dimensions above d, nearest first. */
  function up(d: any) { const out: any[] = []; let x = key(d); while (get(x) && out.length < MAX_DEPTH) { x = get(x).parent; if (!x || out.includes(x)) break; out.push(x); } return out; }
  /** Every dimension below one of these, themselves included: who is touched when a grant changes. */
  function down(keys: any[]) {
    const out = new Set<any>(keys.map(key)); let n = 0;
    while (n !== out.size) { n = out.size; for (const [c, x] of Object.entries<any>(all())) if (out.has(x.parent)) out.add(c); }
    return [...out];
  }
  /** Values of d that lie under `value` of the dimension `from` above it. */
  function under(d: any, from: any, value: any) {
    const chain = [key(d), ...up(d)]; let i = chain.indexOf(key(from)), cur = [value];
    if (i < 0) return [];
    for (; i > 0 && cur.length; i--) {
      const st = q('lvKids', 'SELECT value FROM level WHERE dkey = ? AND pvalue = ?'), next = new Set<any>();
      for (const v of cur) for (const r of st.all(chain[i - 1], v)) next.add(r.value);
      cur = [...next];
    }
    return cur;
  }
  /** Every value the lists know for a dimension: as a child, and as the parent of another. */
  function known(d: any) {
    const out = new Set<any>(q('lvVals', 'SELECT value FROM level WHERE dkey = ?').all(d).map((r: Dict) => r.value));
    for (const [c, x] of Object.entries<any>(all())) if (x.parent === d) for (const r of q('lvPars', 'SELECT DISTINCT pvalue FROM level WHERE dkey = ?').all(c)) out.add(r.pvalue);
    return out;
  }
  const count = (d: any) => q('lvN', 'SELECT COUNT(*) AS n, COUNT(DISTINCT pvalue) AS p FROM level WHERE dkey = ?').get(d);
  const rows = (d: any, n?: any) => q('lvRows', 'SELECT value, pvalue FROM level WHERE dkey = ? ORDER BY pvalue, value LIMIT ?').all(key(d), n || MAX_ROWS);

  /** Once, called by scopes.ts: the lists of before in the one form of lib/samevalue.ts. A value that turns out to have two parents
   *  leaves the list: which one is right is not ours to guess, and the next list or sync says it. */
  function sameLetters() {
    const old = q('lvLt', "SELECT dkey, value, pvalue FROM level WHERE value GLOB '*[^ -~]*' OR pvalue GLOB '*[^ -~]*'").all().filter((r: Dict) => r.value !== same(r.value) || r.pvalue !== same(r.pvalue));
    const del = q('lvLtDel', 'DELETE FROM level WHERE dkey = ? AND value = ?'), two = new Set<string>();
    for (const r of old) {
      const v = same(r.value), p = same(r.pvalue), at = `${r.dkey}\n${v}`, twin = v === r.value ? null : q('lvLtGet', 'SELECT pvalue FROM level WHERE dkey = ? AND value = ?').get(r.dkey, v);
      del.run(r.dkey, r.value);
      if (twin && same(twin.pvalue) !== p) { del.run(r.dkey, v); two.add(at); }
      if (!two.has(at)) q('lvLtPut', 'INSERT OR REPLACE INTO level (dkey, value, pvalue) VALUES (?, ?, ?)').run(r.dkey, v, p);
    }
    return old.length;
  }

  // ── checking a list ─────────────────────────────────────────────────────────
  function pair(b: Dict) {
    const name = h.readDim(b.dimension), parentName = h.readDim(b.parent), d = key(name), p = key(parentName);
    if (d === p) throw bad('A dimension cannot belong to itself.');
    if (up(p).includes(d)) throw bad(`${parentName} already belongs to ${name}. A circle is not possible.`);
    const deep = up(p).length + 1;
    if (deep + Math.max(0, ...down([d]).map((x) => up(x).indexOf(d) + 1)) > MAX_DEPTH) throw bad(`At most ${MAX_DEPTH} levels are supported.`);
    return { d, p, name, parentName };
  }
  const cell = (x: any) => same(x == null ? '' : x).trim();
  /** [{ n: row number, v: [value, parent] }] → { map, errors, same }. */
  function check(list: any) {
    const map = new Map(), at = new Map(), errors: any[] = []; let nErr = 0, same = 0, twice = '';
    const err = (n: any, m: string) => { nErr++; if (errors.length < 50) errors.push({ row: n, message: m }); };
    for (const r of list) {
      const v = cell(r.v[0]), p = cell(r.v[1]);
      if (!v && !p) continue;
      if (!v) { err(r.n, 'The value is empty.'); continue; }
      if (!p) { err(r.n, `"${v.slice(0, 60)}" has no parent.`); continue; }
      if (v === '*' || p === '*') { err(r.n, '"*" is not a value.'); continue; }
      if (v.length > MAX_VALUE || p.length > MAX_VALUE) { err(r.n, `A value is longer than ${MAX_VALUE} characters.`); continue; }
      if (map.has(v)) { if (map.get(v) === p) same++; else { const m = `"${v.slice(0, 60)}" already belongs to "${map.get(v).slice(0, 60)}" (row ${at.get(v)}). A value has one parent only.`; twice = twice || m; err(r.n, m); } continue; }
      map.set(v, p); at.set(v, r.n);
    }
    return { map, errors, errorCount: nErr, same, twice };
  }
  /** Text copied from Excel (tabs), or typed with «;» or «,». */
  function fromText(t: any) {
    const ls = String(t || '').replace(/^\ufeff/, '').split(/\r?\n/), full = ls.filter((x) => x.trim());
    const sep = ['\t', ';', ','].find((s) => full.length && full.every((x) => x.includes(s))) || '\t';
    return ls.map((x, i) => ({ n: i + 1, v: x.split(sep).map((y) => y.trim().replace(/^"(.*)"$/, '$1')) })).filter((r) => r.v.some(Boolean));
  }
  /** Which two columns: by their header when it is one we know, otherwise the first two, and then the first row is data. */
  function columns(list: any[], o: Dict) {
    if (!list.length) throw bad('The list is empty.');
    const h0 = list[0].v.map((x: any) => h.mail(x).replace(/^\ufeff/, ''));
    const find = (names: any) => h0.findIndex((x: any) => names.includes(x));
    const a = find(['value', 'child', o.d]), b = find(['parent', 'belongs to', o.p]);
    if (a >= 0 && b >= 0 && a !== b) return list.slice(1).map((r: Dict) => ({ n: r.n, v: [r.v[a], r.v[b]] }));
    if (list.every((r: Dict) => cell(r.v[1]) === '')) throw bad(`Two columns are required: ${o.name} and ${o.parentName}.`);
    return list.map((r: Dict) => ({ n: r.n, v: [r.v[0], r.v[1]] }));
  }
  function report(o: Dict, map: any) {
    const existing = new Map<string, any>(rows(o.d).map((r: Dict) => [r.value, r.pvalue])), used = h.dims().find((x: Dict) => x.key === o.d);
    let add = 0, moved = 0; for (const [v, p] of map) { if (!existing.has(v)) add++; else if (existing.get(v) !== p) moved++; }
    const missing = used && used.values.length ? used.values.filter((v: any) => !map.has(v)) : [];
    const by = new Map(); for (const p of map.values()) by.set(p, (by.get(p) || 0) + 1);
    return { rows: map.size, parents: by.size, add, moved, del: [...existing.keys()].filter((v) => !map.has(v)).length, missing: missing.slice(0, 20), missingCount: missing.length,
      sample: [...by].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(0, 12).map(([p, n]) => ({ parent: p, n, values: [...map].filter((x) => x[1] === p).slice(0, 4).map((x) => x[0]) })) };
  }
  function checkList(b: Dict, by: any) {
    const o = pair(b);
    let list;
    if (b.b64) { try { list = h.readFile(Buffer.from(String(b.b64), 'base64'), String(b.fileName || 'file').slice(0, 120)); } catch (e) { throw bad(e.message); } list = list.filter((r: Dict) => r.v.some((x: any) => cell(x))); } else list = fromText(b.text);
    if (list.length > MAX_ROWS) throw bad(`At most ${MAX_ROWS.toLocaleString('en-US')} rows.`);
    const c = check(columns(list, o));
    const out: Dict = Object.assign({ name: o.name, parentName: o.parentName, errors: c.errors, errorCount: c.errorCount }, report(o, c.map));
    for (const [k, v] of pending) if (Date.now() - v.at > 1800000 || pending.size > 20) pending.delete(k);
    if (!c.errorCount && c.map.size) { out.token = crypto.randomBytes(16).toString('hex'); pending.set(out.token, { o, map: c.map, by: h.mail(by), at: Date.now(), file: b.b64 ? String(b.fileName || '').slice(0, 120) : '' }); }
    return out;
  }
  function put(o: Dict, map: any) {
    q('lvDel', 'DELETE FROM level WHERE dkey = ?').run(o.d);
    const st = q('lvIns', 'INSERT INTO level (dkey, value, pvalue) VALUES (?, ?, ?)');
    for (const [v, p] of map) st.run(o.d, v, p);
  }
  function commit(token: any, by: any) {
    const x = pending.get(String(token || ''));
    if (!x || x.by !== h.mail(by)) throw bad('This check has expired. Check the list again.', 410);
    pending.delete(String(token));
    const o = pair({ dimension: x.o.name, parent: x.o.parentName });      // another admin may have changed the levels meanwhile
    tx(() => { if (get(o.d) && get(o.d).parent !== o.p) h.closeFree(down([o.d]), x.by); put(o, x.map); save(o.d, null); save(o.d, { parent: o.p, name: o.name, parentName: o.parentName, source: x.file ? 'file' : 'manual', file: x.file, by: x.by, at: Date.now() });
      log(x.by, 'level', `${o.name} belongs to ${o.parentName}: list of ${x.map.size} value(s) saved${x.file ? ` from file "${x.file}"` : ''}`); });
    h.changed([o.d]);
    return { ok: true, rows: x.map.size };
  }
  function clear(b: Dict, by: any) {
    const d = key(b.dimension), existing = get(d);
    if (!existing) throw bad('This dimension does not belong to another one.', 404);
    const touched = down([d]);
    tx(() => { h.closeFree(touched, h.mail(by)); q('lvDel', 'DELETE FROM level WHERE dkey = ?').run(d); save(d, null); log(h.mail(by), 'level', `${existing.name} no longer belongs to ${existing.parentName}`); });
    h.changed(touched);
    return { ok: true };
  }

  // ── from the customer's database ────────────────────────────────────────────
  const clean = (raw: any[], o: Dict) => {
    if (!raw.length) return { map: new Map(), skipped: 0, why: [] as any[] };
    const names = Object.keys(raw[0]), col = (ns: any) => names.find((x) => ns.includes(h.mail(x)));
    const a = col(['value', 'child', o.d]), b = col(['parent', 'belongs to', o.p]);
    if (!a || !b) throw bad(`The query must return two columns: value (or ${o.name}) and parent (or ${o.parentName}).`);
    const c = check(raw.map((r: Dict, i: number) => ({ n: i + 1, v: [r[a], r[b]] })));
    // A value with two parents stops the sync: which people lose or gain rows would depend on the order of the rows.
    if (c.twice) throw bad(c.twice);
    return { map: c.map, skipped: c.errorCount, why: [...new Set(c.errors.map((e) => e.message))].slice(0, 3) };
  };
  async function test(b: any) {
    const o = pair(b), s = h.readSync(b), c = clean(await h.ask(s.connection, s.sql), o);
    return Object.assign(report(o, c.map), { skipped: c.skipped, why: c.why });
  }
  function saveSync(b: any, by: any) {
    const o = pair(b), s = h.readSync(b), existing = get(o.d), x = h.TZ.text(Date.now());
    const same = existing && existing.source === 'sync' && existing.connection === s.connection && existing.sql === s.sql && existing.parent === o.p;
    tx(() => {
      if (existing && existing.parent !== o.p) { h.closeFree(down([o.d]), h.mail(by)); q('lvDel', 'DELETE FROM level WHERE dkey = ?').run(o.d); }      // the old list speaks of other parents
      if (!same) save(o.d, null);
      save(o.d, Object.assign({ parent: o.p, name: o.name, parentName: o.parentName, source: 'sync', connection: s.connection, sql: s.sql, time: s.time, by: h.mail(by), at: Date.now(), tries: 0, tried: x.slice(11, 16) >= s.time ? x.slice(0, 10) : '' }, same ? {} : { last: null, held: null, error: null }));
      log(h.mail(by), 'level', `${o.name} belongs to ${o.parentName}: read from ${s.connection}, daily at ${s.time}`);
    });
    h.changed([o.d]);
    return { ok: true };
  }
  async function run(d: any, by: string, force?: any) {
    d = key(d); const existing = get(d);
    if (!existing || existing.source !== 'sync') throw bad('Configure the database query first.');
    if (running.has(d)) throw bad('A sync is already running.', 409);
    running.add(d);
    const t0 = Date.now(), o = { d, p: existing.parent, name: existing.name, parentName: existing.parentName };
    try {
      const c = clean(await h.ask(existing.connection, existing.sql), o), before = count(d).n, odd = h.suspicious(c.map.size, before);
      if (!get(d) || get(d).parent !== o.p || get(d).sql !== existing.sql) throw bad('The setting changed while the query was running. Run it again.', 409);
      const r = report(o, c.map);
      if (odd && !(force && c.map.size)) {
        save(d, { held: { at: t0, why: odd, rows: c.map.size, before, add: r.add, del: r.del }, error: null });
        log(by, 'level_held', `${o.name} → ${o.parentName}: list held for review, no changes applied. ${odd}`);
        return { ok: false, held: get(d).held };
      }
      tx(() => { put(o, c.map); save(d, { last: { at: t0, rows: c.map.size, add: r.add, del: r.del, moved: r.moved, skipped: c.skipped }, held: null, error: null });
        if (r.add || r.del || r.moved) log(by, 'level', `${o.name} → ${o.parentName}: ${c.map.size} value(s) from the database, ${r.add} added, ${r.del} removed, ${r.moved} moved`); });
      if (r.add || r.del || r.moved) h.changed([d]);
      return { ok: true, last: get(d).last };
    } catch (e) {
      if (get(d)) save(d, { error: { at: t0, message: String(e.message).slice(0, 400) } });
      throw e;
    } finally { running.delete(d); }
  }
  /** Once a day each, like the table itself; asked again half an hour after a failure, three times. */
  async function tick(now: number) {
    const t = now || Date.now(), x = h.TZ.text(t), day = x.slice(0, 10), hm = x.slice(11, 16);
    for (const d of Object.keys(all())) {
      const s = get(d);                                   // an admin may have disconnected it while another list was read
      if (!s || s.source !== 'sync' || hm < s.time || running.has(d)) continue;
      const again = s.tried === day && s.error && s.tries > 0 && s.tries < 4 && t - s.error.at >= 1800000;
      if (s.tried === day && !again) continue;
      save(d, { tried: day, tries: again ? s.tries + 1 : 1 });
      try { await run(d, 'system'); } catch (e) { /* kept in the state, shown on the page and on Health */ }
    }
  }
  function issues() {
    const out: any[] = [];
    for (const [d, s] of Object.entries<any>(all())) {
      if (s.source !== 'sync') continue;
      const name = `${s.name} → ${s.parentName}`;
      if (s.error) out.push({ k: `level-error-${d}`, title: `Row-level security: list ${name} failed`, detail: `${s.error.message} The last list remains in force.`, at: s.error.at });
      else if (s.held) out.push({ k: `level-held-${d}`, title: `Row-level security: list ${name} requires review`, detail: `${s.held.why} No changes were applied.`, at: s.held.at });
    }
    return out;
  }
  /** For the page. */
  const view = (d: any) => { const s = get(d); if (!s) return null; const n = count(key(d));
    return { parent: s.parent, parentName: s.parentName, source: s.source, file: s.file || '', connection: s.connection || '', sql: s.sql || '', time: s.time || '', at: s.at, last: s.last || null, held: s.held || null, error: s.error || null, rows: n.n, parents: n.p, running: running.has(key(d)) }; };

  return { SQL, sameLetters, reset: () => { memo = null; }, get, up, down, under, known, rows, view, checkList, commit, clear, test, saveSync, run, tick, issues };
};
