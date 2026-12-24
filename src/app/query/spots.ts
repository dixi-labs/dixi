/* query/spots.js — «Worth a look»: the few points of a model that fall outside their own usual range. No AI and no guess about
 * the cause: each point is compared with its own past, and Explain takes over from there.
 *
 *   look({ model, today, ask }) → { spots, asOf, asked, none? }      ask(spec) → { rows, truncated } (row-level security applies there)
 *
 * What is checked, for up to two measures that add up (or the number of rows):
 *   gap      a weekday that always has rows had none                       (last 4 weeks)
 *   day      a day against the same weekday of the 8 weeks before          (last 4 weeks)
 *   week     the last complete week against the 12 before
 *   share    a value's share of the last complete month against its share in the 12 months before — a share, because in a strong
 *            season everything rises together; also «stopped» (it had rows every month) and «new»
 * «Outside» = further from the median than 3.5 robust standard deviations (median absolute deviation: one old peak does not
 * widen the range) and by a visible amount. The last day of the data is left out: it may still be filling up.
 *
 * Cost: at most 5 questions — the days once, the number of values per field once, then up to 3 fields. */
import type { Dict } from '../types/core.js';
import E = require('./engine.js');
const MAX_SPOTS = 6, MAX_FIELDS = 3, MAX_MEMBERS = 60;

const day = (d: any, n: number) => E.shiftLevel(d, 'day', n);
const median = (xs: any[]) => { const s = xs.slice().sort((a: number, b: number) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
/** A value against its own past → { z, lo, hi, mid } when it falls outside, else null. min = the least visible change (0.15 = 15 %). */
function outside(x: number, past: any[], min: number) {
  const mid = median(past), mad = median(past.map((v: number) => Math.abs(v - mid))), dev = Math.abs(x - mid);
  if (!dev || dev < Math.abs(mid) * min) return null;
  const z = dev / Math.max(1.4826 * mad, Math.abs(mid) * 0.03, 1e-9);
  if (z < 3.5) return null;
  // What is usual, in words a reader can check: the range of the past without its highest and lowest value.
  const s = past.slice().sort((a: number, b: number) => a - b), cut = s.length >= 8 ? 1 : 0, lo = s[cut], hi = s[s.length - 1 - cut];
  return x >= lo && x <= hi ? null : { z: Math.round(z * 10) / 10, lo, hi, mid };
}

/** Which date, measures and fields of a model are looked at. */
function pick(model: Dict) {
  const cols = model.columns.filter((c: Dict) => !c.hidden), date = cols.find((c: Dict) => c.name === model.dateFilter && c.type === 'date') || (model.dateFilter ? null : cols.find((c: Dict) => c.type === 'date'));
  const ms = cols.filter((c: Dict) => c.role === 'measure' && c.type === 'number' && (c.agg || 'sum') === 'sum').slice(0, 2).map((c: Dict) => ({ def: { col: c.name, fn: 'sum' }, col: c.name, label: c.label || c.name }));
  return { date, measures: ms.length ? ms : [{ def: { fn: 'count' }, col: '', label: 'Number of rows' }], fields: cols.filter((c: Dict) => c.role !== 'measure' && c.type === 'string').slice(0, 8) };
}

/** Days: gaps, odd days and the last complete week. rows = [day, m1, m2…] */
function byDay(rows: Dict, k: number, asOf: number, today: number) {
  const at = new Map<string, any>(rows.map((r: any[]) => [E.isoDay(r[0]), r.slice(1).map((v: any) => (v === null || v === undefined ? null : Number(v)))])), out: any[] = [];
  const first = [...at.keys()].filter(Boolean).sort()[0];
  for (let i = 1; i <= 28; i++) {
    const d = day(asOf, -i), past: any[] = []; if (d < first) break;
    for (let w = 1; w <= 8; w++) { const p = day(d, -7 * w); if (p >= first && at.has(p)) past.push(at.get(p)); }
    if (!at.has(d)) { if (past.length === 8) out.push({ kind: 'gap', period: d, level: 'day', measure: 0, z: 99 }); continue; }
    if (past.length < 6) continue;
    for (let m = 0; m < k; m++) { const x = at.get(d)[m], ps = past.map((p) => p[m]).filter((v) => v !== null), o = x === null || ps.length < 6 ? null : outside(x, ps, 0.25); if (o) out.push(Object.assign({ kind: 'day', period: d, level: 'day', measure: m, value: x }, o)); }
  }
  // Weeks from Monday. The last one counts when it is over in the data: its Sunday is before the last day, or that day itself is past.
  let w = E.levelOf(asOf, 'week'); if (!(day(w, 6) === asOf && asOf < today)) w = day(w, -7);
  const sum = (from: any, m: number) => { let s = 0, n = 0; for (let i = 0; i < 7; i++) { const r = at.get(day(from, i)); if (r && r[m] !== null) { s += r[m]; n++; } } return n ? s : null; };
  for (let m = 0; m < k; m++) {
    const x = sum(w, m), past: any[] = []; for (let i = 1; i <= 12; i++) { const p = day(w, -7 * i); if (p < first) break; const s = sum(p, m); if (s !== null) past.push(s); }
    const o = x === null || past.length < 8 ? null : outside(x, past, 0.15); if (o) out.push(Object.assign({ kind: 'week', period: w, level: 'week', measure: m, value: x }, o));
  }
  return out;
}

/** The values of one field, by month. rows = [month, value, m1, m2…]; month = the last complete one. */
function byMonth(rows: any, k: number, month: any) {
  const total = new Map(), of = new Map(), none = JSON.stringify(null), out: any[] = [];
  for (const r of rows) {
    const mo = E.levelOf(r[0], 'month'), id = r[1] === undefined || r[1] === '' ? none : JSON.stringify(r[1]); if (!mo) continue;
    if (!total.has(mo)) total.set(mo, Array(k).fill(0)); if (!of.has(id)) of.set(id, new Map());
    const vs = r.slice(2, 2 + k).map((v: any) => Number(v) || 0), mine = of.get(id).get(mo) || Array(k).fill(0);
    vs.forEach((v: any, i: string | number) => { total.get(mo)[i] += v; mine[i] += v; }); of.get(id).set(mo, mine);
  }
  if (!total.has(month) || of.size < 2) return out;
  const months: any[] = []; for (let i = 1; i <= 12; i++) { const p = E.shiftLevel(month, 'month', -i); if (total.has(p)) months.push(p); }
  for (let m = 0; m < k; m++) {
    if (!(total.get(month)[m] > 0)) continue;
    const past = months.filter((p) => total.get(p)[m] > 0); if (past.length < 6) continue;
    for (const [id, mine] of of) {
      const share = (p: any) => (mine.has(p) ? mine.get(p)[m] : 0) / total.get(p)[m], x = share(month), before = past.map(share), had = past.filter((p) => mine.has(p)).length;
      const base = { period: month, level: 'month', measure: m, member: JSON.parse(id), value: x };
      if (!mine.has(month)) { if (had === past.length && median(before) >= 0.01) out.push(Object.assign(base, { kind: 'stopped', z: 50, lo: Math.min(...before), hi: Math.max(...before) })); continue; }
      if (!had) { if (x >= 0.02) out.push(Object.assign(base, { kind: 'new', z: 20 })); continue; }
      if (had < 6) continue;
      const o = outside(x, before, 0.2); if (o && Math.abs(x - o.mid) >= 0.01) out.push(Object.assign(base, { kind: 'share' }, o));
    }
  }
  return out;
}

/** The strongest of each kind first, one place per point (two measures of the same day say the same thing). */
function best(all: any[]) {
  const seen = new Set<any>(), room: Dict = { gap: 1, week: 1, day: 2, stopped: 2, new: 1, share: 3 }, order = ['stopped', 'gap', 'week', 'share', 'day', 'new'];
  return all.slice().sort((a: Dict, b: Dict) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.z - a.z || a.measure - b.measure).filter((s: Dict) => {
    const id = JSON.stringify([s.level, s.period, s.field || '', s.member === undefined ? '' : s.member]);
    if (seen.has(id) || room[s.kind] < 1) return false;
    seen.add(id); room[s.kind]--; return true;
  }).slice(0, MAX_SPOTS);
}

async function look({ model, today, ask }: Dict) {
  const p = pick(model), k = p.measures.length, defs = p.measures.map((m: Dict) => m.def); let asked = 0;
  const q = (spec: any) => { asked++; return ask(spec); };
  if (!p.date) return { spots: [] as any[], asked, none: 'date' };
  const span = (from: any, to: any) => [{ col: p.date.name, op: 'span', from, to }];
  const d = await q({ dims: [{ col: p.date.name, level: 'day' }], measures: defs, filters: span(day(today, -400), day(today, 1)) });
  const days = d.rows.map((r: any[]) => E.isoDay(r[0])).filter(Boolean).sort(), asOf = days[days.length - 1];
  if (days.length < 28) return { spots: [] as any[], asOf, asked, none: 'short' };
  let all = byDay(d.rows, k, asOf, today);
  let month = E.levelOf(asOf, 'month'); if (!(day(E.shiftLevel(month, 'month', 1), -1) === asOf && asOf < today)) month = E.shiftLevel(month, 'month', -1);
  const until = E.shiftLevel(month, 'month', 1);
  if (p.fields.length && days[0] <= E.shiftLevel(month, 'month', -5)) {
    const n = (await q({ dims: [] as any[], measures: p.fields.map((f: Dict) => ({ col: f.name, fn: 'countd' })), filters: span(E.shiftLevel(month, 'month', -1), until) })).rows[0] || [];
    for (const f of p.fields.filter((x: any, i: string | number) => Number(n[i]) >= 2 && Number(n[i]) <= MAX_MEMBERS).slice(0, MAX_FIELDS)) {
      const r = await q({ dims: [{ col: p.date.name, level: 'month' }, { col: f.name }], measures: defs, filters: span(E.shiftLevel(month, 'month', -12), until) });
      if (!r.truncated) all = all.concat(byMonth(r.rows, k, month).map((s) => Object.assign(s, { field: f.name, fieldLabel: f.label || f.name })));
    }
  }
  return { spots: best(all).map((s: Dict) => Object.assign({}, s, { mid: undefined, date: p.date.name, measure: p.measures[s.measure].col, measureLabel: p.measures[s.measure].label })), asOf, asked };
}
export { look, outside, best };
