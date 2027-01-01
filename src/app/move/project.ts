// project.ts — what the screen and an AI are told about an old report that was read from its project (pbip.ts). The screens and the
// rights are in reports/compare.ts.
//
// The formulas of the old report are the best description of its numbers there is, so the request for an AI carries them. Values
// written in them («Region = "North"») leave Dixi only when the person asks for it. What a row rule says never does.

import type { Dict } from '../types/core.js';
import type { Class, Old, Part } from './fit.js';
import zlib = require('node:zlib');
import B = require('./pbip.js');
import F = require('./fit.js');
import D = require('./dax.js');
import M = require('./mquery.js');

const MAX_BODY = 7 * 1048576, MAX_OPEN = 32 * 1048576, LONG = 60000;
const fail = (m: string, code = 422) => Object.assign(new Error(m), { user: true, code });

/** body.files: { path: text }, packed by the browser as base64 of gzip of JSON. */
function open(body: Dict) {
  let files: unknown;
  try { files = JSON.parse(zlib.gunzipSync(Buffer.from(String(body.files || ''), 'base64'), { maxOutputLength: MAX_OPEN }).toString('utf8')); }
  catch (e) { throw fail(e.code === 'ERR_BUFFER_TOO_LARGE' ? 'This project is too large to check.' : 'The project could not be read. Select its folder again.'); }
  return B.read(files as Dict, body.report === undefined ? undefined : String(body.report));
}
const known = (old: Old, skip: unknown) => (Array.isArray(skip) ? skip.map(String).filter((id) => old.pages.some((p) => p.id === id)) : F.skipped(old));

/** The answer in a few numbers: part of every view of a move. */
function brief(old: Old, skip: string[]) { const j = F.judge(old, skip); return { name: old.name, verdict: j.verdict, all: j.all, counts: j.counts }; }
const ORDER: Class[] = ['stay', 'other', 'review', 'check', 'ok'];
const byWork = <T extends { level: Class }>(list: T[]) => list.map((x, i) => ({ x, i })).sort((a, b) => ORDER.indexOf(a.x.level) - ORDER.indexOf(b.x.level) || a.i - b.i).map((y) => y.x);
/** Everything that was found, for the person who opens it. */
function full(old: Old, skip: string[]) {
  const j = F.judge(old, skip), of = (...kinds: string[]) => byWork(j.parts.filter((p) => kinds.includes(p.kind))).map((p) => ({ name: p.name, table: p.table || '', kind: p.kind, level: p.level, why: p.why, source: p.source || '', text: (p.sql || p.text || '').slice(0, 6000) }));
  return Object.assign(brief(old, skip), { remote: old.remote, filters: old.filters, skip,
    pages: old.pages.map((p) => ({ id: p.id, name: p.name, kind: p.kind, hidden: p.hidden, charts: p.charts.length, filters: p.filters, on: !skip.includes(p.id) })),
    charts: byWork(j.charts).map((c) => ({ page: c.page, type: c.name, title: c.title, level: c.level, why: c.why, dixi: c.dixi, fields: c.fields })),
    formulas: of('measure', 'column'), tables: of('table'), rules: of('role'), ways: of('way'), unused: j.unused.map((u) => ({ kind: u.kind, name: u.name, table: u.table || '' })) });
}

/** For the MCP tool compare_numbers. An assistant that may edit the report reads its data anyway, so the formulas are whole. */
function forAi(old: Old, skip: string[]) {
  const j = F.judge(old, skip), left = { n: 150000 }, text = (s: string | undefined) => { if (!s) return undefined; left.n -= s.length; return left.n < 0 ? '(left out: too long)' : s; }, kinds = (...k: string[]) => byWork(j.parts.filter((p) => k.includes(p.kind)));
  return { read_from: 'the Power BI project of the old report', fit: j.verdict, formulas_missing: old.remote || undefined, filters_on_every_page: old.filters,
    pages: old.pages.filter((p) => !skip.includes(p.id)).map((p) => ({ name: p.name, kind: p.kind, filters_set: p.filters, charts: p.charts.map((c) => ({ type: c.name, title: c.title || undefined, in_dixi: c.dixi || undefined, fields: c.fields, note: c.why.join('. ') || undefined })) })),
    formulas: kinds('measure', 'column').map((p) => ({ name: p.name, table: p.table, kind: p.kind === 'column' ? 'calculated column' : 'measure', dax: text(p.text), work: p.level, note: p.why.join('. ') || undefined })),
    tables: kinds('table').map((p) => ({ name: p.name, source: p.source, sql: text(p.sql), steps: text(p.text), work: p.level, note: p.why.join('. ') || undefined })),
    relationships: j.links, row_rules: kinds('role').map((p) => ({ role: p.name, on: p.source, work: p.level, note: p.why.join('. ') || undefined })), other: kinds('way').map((p) => `${p.name}. ${p.why.join('. ')}`) };
}

const q = (s: unknown) => '`' + String(s).replace(/`/g, "'").replace(/\s+/g, ' ') + '`';
const fence = (kind: string, s: string) => ['```' + kind, s.replace(/```/g, "'''"), '```'];
/** The part of a request about the old report: names and formulas; with `values` also the values written in them. */
function lines(old: Old, skip: string[], values: boolean) {
  const j = F.judge(old, skip), L: string[] = [], parts = (...k: string[]) => j.parts.filter((p) => k.includes(p.kind)), dax = (s: string) => (values ? s : D.masked(s)).trim(), note = (p: { why: string[] }) => (p.why.length ? ` (${p.why.join('; ')})` : '');
  L.push('', '## The old report, read from its Power BI project', '');
  if (old.remote) L.push('Its model is in the Power BI service, so its formulas are not here: ask me for them.', '');
  if (old.filters.length) L.push(`Filters on every page: ${old.filters.map(q).join(', ')}. Ask me for their values.`, '');
  old.pages.filter((p) => !skip.includes(p.id)).forEach((p) => {
    L.push(`**Page ${q(p.name)}**${p.kind === 'page' ? '' : p.kind === 'tooltip' ? ' (shown while pointing at a chart)' : ' (opened from a row of another page)'}${p.filters.length ? `, filtered by ${p.filters.map(q).join(', ')}` : ''}`);
    p.charts.forEach((c) => L.push(`- ${c.name}${c.title ? ` ${q(c.title)}` : ''}: ${c.fields.map(q).join(', ') || 'no fields'}${c.dixi && c.level !== 'ok' ? `. In Dixi: ${c.dixi}` : ''}${note(c)}`)); L.push('');
  });
  const m = parts('measure', 'column'); if (m.length) { L.push('### Formulas', '', 'The same meaning in SQL or in the metrics of the package. Mark what you are not sure about, do not guess.', ''); m.forEach((p) => L.push(`**${p.kind === 'column' ? `${p.table}[${p.name}]` : p.name}**${note(p)}`, ...fence('dax', dax(p.text || '')), '')); }
  const t = parts('table'); if (t.length) { L.push('### Tables', ''); t.forEach((p) => { L.push(`- **${p.name}**: ${p.source || 'no source'}${note(p)}`); if (p.source === 'Calculated table' || p.source === 'Calculation group') L.push(...fence('dax', dax(p.text || ''))); else if (values && (p.sql || p.text)) L.push(...fence(p.sql ? 'sql' : 'powerquery', p.sql || p.text || '')); else { const s = M.outline(p.text || '').filter((x) => x.startsWith('Table.')); if (s.length || p.sql) L.push(`  ${p.sql ? 'Written as SQL: ask me for it. ' : ''}${s.length ? 'Steps: ' + s.join(', ') : ''}`.trimEnd()); } }); L.push(''); }
  if (j.links.length) L.push('### Relationships', '', ...j.links.map((l) => `- ${q(l.from)} → ${q(l.to)}${l.many ? ', many to many' : ''}${l.both ? ', filters in both directions' : ''}${l.active ? '' : ', switched off'}`), '');
  const r = parts('role'), w = parts('way');
  if (r.length) L.push('### Row-level security', '', ...r.map((p) => `- Role ${q(p.name)} limits ${p.source || 'nothing'}${note(p)}`), '', 'Plan it with me before you write the package.', '');
  if (w.length) L.push('### Also', '', ...w.map((p) => `- ${p.name}. ${p.why.join('. ')}`), '');
  const all = L.join('\n'); return all.length <= LONG ? L : [all.slice(0, LONG), '', '(Shortened: call compare_numbers for the rest, or ask me.)'];
}

export { open, known, brief, full, forAi, lines, MAX_BODY };
export type { Part };
