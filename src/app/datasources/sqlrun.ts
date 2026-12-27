// sqlrun.ts — Run in the SQL editor (sql-editor.client.ts): the first rows of one SELECT, or of the part of it that is selected.
//
// It gives nothing new to anybody. Who may ask is who may define a model from a SELECT on the connection (models.js checks it before
// it calls this), the statement passes the same check, and it runs in the same place as in a model: inside a sub-query with a LIMIT,
// through explore.js (60 s, a limited number of queries per person and minute, one log line). The answer is not kept.

import type { Dict, User } from '../types/core.js';
import Q = require('../query/sql.js');
import X = require('../query/sqltext.js');
import { mail } from '../lib/http-util.js';

const ROWS = 200, CELL = 1000;
const wrong = (o: Dict) => Object.assign(new Error(o.message), { at: o.at });
const cell = (v: any) => { const s = v !== null && typeof v === 'object' ? JSON.stringify(v) : v; return typeof s === 'string' && s.length > CELL ? s.slice(0, CELL) + '…' : s === undefined ? null : s; };

/** d = { connectors, explore, lint, typesOf } → { columns: [{ name, type }], rows: [[…]], truncated, ordered, ms }.
 *  An error carries «at», the offset in b.sql it is about, when that is known. */
async function run(d: Dict, user: User, b: Dict) {
  const conn = String(b.conn || ''), sql = String(b.sql || '');
  if (!d.connectors.canUse(user, conn)) throw new Error('This connection is not shared with you.');
  if (!d.connectors.isSql(conn)) throw new Error('Models support only SQL connections and Dixi tables.');
  const t = d.connectors.typeOf(conn);
  d.lint(sql, t);
  const skip = /^\s*/.exec(sql)![0].length, text = X.body(sql, t), ordered = X.hasClause(sql, t, 'ORDER');
  // A sub-query need not keep its ORDER BY. With the limit inside, the rows are at least the first ones of that order.
  const inside = ordered && t !== 'sqlserver' && !['LIMIT', 'OFFSET', 'FETCH', 'FOR'].concat(t === 'clickhouse' ? ['SETTINGS', 'FORMAT'] : []).some((w) => X.hasClause(sql, t, w)) ? Q.limit(t, text, ROWS + 1) : text;
  const full = Q.limit(t, `SELECT * FROM (${inside}) dixi_m`, ROWS + 1), r = await d.explore.run(conn, full, ROWS);
  if (!r.ok) {
    const e = X.errorAt(r, text, full.slice(0, full.indexOf('(') + 1), t);
    throw wrong({ message: e.message, at: e.at === undefined ? undefined : e.at + skip });
  }
  const names = (r.columns || []).map((c: Dict) => c.name), seen = new Set<any>();
  // A row is an object by column name: of two columns with one name only the last would be left, and nobody would see it.
  for (const n of names) { const k = String(n).toLowerCase(); if (seen.has(k)) throw new Error(`Two columns are named "${n}". Give one of them another name with AS.`); seen.add(k); }
  const type = new Map<string, any>((r.rows.length ? d.typesOf(r.rows.slice(0, 50)) : []).map((c: Dict) => [c.name, c.type]));
  d.explore.appendLog({ user: mail(user.email), conn, mode: 'sql', rows: r.rows.length, ms: r.ms, ok: true });
  return { columns: names.map((name: any) => ({ name, type: type.get(name) || 'string' })), rows: r.rows.map((x: Dict) => names.map((n: string | number) => cell(x[n]))), truncated: !!r.truncated, ordered, ms: r.ms };
}
export = run;
