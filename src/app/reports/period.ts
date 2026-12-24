// period.ts — what a refresh reads: from when, to when (the data periods and refresh design notes, R1 + R2).
//
// Only for reports that refresh from a connection. A finished HTML file, or a package whose queries use no connection,
// has nothing to declare: every function here then answers «not applicable» and Dixi behaves as it always did.
//
// The package declares a RULE in spec.json, never dates:
//   "period": { "window": "month", "until": "now", "history": true, "compare": "previous_month" }
//   "queries": [{ …, "time": "day", "window": "12_months" }]
// For one run Dixi turns the rule into dates, hands them to the SQL ({{from}}, {{to}}, {{prev_from}}, {{prev_to}}), measures
// what the source really returned, and embeds both in the page. The HTML only shows them.
//
// A period's key is always the LAST DAY OF ITS DATA (YYYY-MM-DD): «yesterday's numbers», run on the 19th, are period 18.
// Times are kept as «local milliseconds» (tz.js): the clock of the report's time zone, readable with getUTC*.
// One day may hold several VERSIONS (R3): «2026-12-19» is the day's own version (run by hand, or by a once-a-day schedule),
// «2026-12-19T1000» the run scheduled at 10:00, kept on its own. «Version key» below means either form.
// Pure functions, no state, no I/O: used by server.js, live.js, cockpit-core/, mcp.js and the query process.

import type { Dict, Fn } from '../types/core.js';
import T = require('../lib/tz.js');
const DAY = 86400000;
const WINDOWS = ['day', 'week', 'month', 'quarter', 'year', '7_days', '30_days', '12_months', 'all'];
// state = the source only knows «now» (stock on hand, a sheet people keep editing). lookup = a list without dates
// (stores, targets): it has no say in which dates the report covers.
const Q_WINDOWS = WINDOWS.concat(['state', 'lookup']);
const UNTILS = ['now', 'yesterday', 'last_month'];
const COMPARES = ['none', 'previous_day', 'previous_week', 'previous_month', 'previous_year'];
const KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const VER_RE = /^\d{4}-\d{2}-\d{2}(T([01]\d|2[0-3])[0-5]\d)?$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_TIMES = 12;                       // runs a day of one schedule rule
const NEW_VARS = /\{\{\s*(prev_)?(from|to)(_date|_utc)?\s*\}\}/;
const DATE_VARS = /\{\{\s*((prev_)?(from|to)(_date|_utc)?|run_date|month_start|prev_month_start|year_start|rel_[a-z0-9]+_(from|to))\s*\}\}/;

/** The day of a version key, its scheduled time («10:00» or ''), and both for people. */
const dayPart = (k: any) => String(k || '').slice(0, 10);
const timePart = (k: any) => (String(k || '').length === 15 ? `${k.slice(11, 13)}:${k.slice(13)}` : '');
const verName = (k: any) => (timePart(k) ? `${dayPart(k)} ${timePart(k)}` : String(k || ''));
const verKey = (day: any, hhmm: string) => `${day}T${hhmm.replace(':', '')}`;
/** Several run times a day → sorted, unique, valid. */
const times = (v: any) => [...new Set((Array.isArray(v) ? v : [v]).map((x) => String(x || '').trim()).filter((x) => TIME_RE.test(x)))].sort().slice(0, MAX_TIMES);

/** The report's own time zone, or the installation's. */
const tzOf = (spec: Dict) => (spec && spec.period && typeof spec.period.tz === 'string' && spec.period.tz) || T.APP;
const local = (ms: number, tz: any) => T.toLocal(ms, tz);
/** The real moment of «that day at HH:MM» on the report's clock. */
const epoch = (day: string, hhmm: string, tz: any) => T.toUtc(Date.parse(`${day}T${hhmm}:00Z`), tz);
const iso = (t: any) => new Date(t).toISOString();
const dayOf = (t: number | null) => iso(t).slice(0, 10);
const keyMs = (k: string) => Date.parse(k + 'T00:00:00Z');
const ymd = (t: any) => { const d = new Date(t); return [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()]; };
const at = (y: number, m: number | undefined, d: number | undefined) => Date.UTC(y, m, d);
const lastDom = (y: number, m: number) => new Date(at(y, m + 1, 0)).getUTCDate();

/** Does this package refresh from a source at all? (no connection → nothing to declare) */
const applies = (spec: Dict) => !!(spec && Array.isArray(spec.queries) && spec.queries.some((q: Dict) => q && q.connection));
const declared = (spec: Dict) => !!(applies(spec) && spec.period && typeof spec.period === 'object');
const windowOf = (spec: Dict, q: Dict) => (q && q.window) || (declared(spec) ? spec.period.window : '');
const untilOf = (spec: Dict) => (declared(spec) && spec.period.until) || 'now';
/** Can an old date be refreshed and give THAT date's numbers? Only a declared package can answer (null = unknown). */
function history(spec: Dict) {
  if (!declared(spec)) return null;
  return spec.period.history !== false && !spec.queries.some((q: any) => windowOf(spec, q) === 'state');
}

/** Note which queries read ONLY the stretch the numbers are compared with ({{prev_from}} / {{prev_to}}, none of the report's own
 *  dates): last month's rows must not decide what the page says this month's numbers cover. `sql`: file → text. → spec */
function mark(spec: Dict, sql: Fn) {
  for (const q of (declared(spec) && spec.queries) || []) {
    if (!q) continue;
    let t = `${q.path || ''} ${q.range || ''}`;
    if (typeof q.file === 'string' && /\.sql$/.test(q.file)) { try { t = String(sql(q.file) || ''); } catch { t = ''; } }
    if (/\{\{\s*prev_(from|to)/.test(t) && !DATE_VARS.test(t.replace(/\{\{\s*prev_(from|to)(_date|_utc)?\s*\}\}/g, ''))) q.compared = true;
  }
  return spec;
}
/** Check the declaration. → error text or null. `sql`: file path → content, when the caller has the files. */
function check(spec: Dict, sql?: Fn) {
  if (!spec || !Array.isArray(spec.queries)) return null;
  const read = (q: Dict) => (q && typeof q.file === 'string' && /\.sql$/.test(q.file) && sql ? String(sql(q.file) || '') : [q && q.path, q && q.range].filter(Boolean).join(' '));
  for (const q of spec.queries) {
    if (!q) continue;
    if (q.time !== undefined && !(typeof q.time === 'string' && /^[\p{L}_][\p{L}\p{N}_ .-]{0,63}$/u.test(q.time))) return `Query "${q.label}": "time" must be the name of a date column in its result.`;
    if (q.window !== undefined && !Q_WINDOWS.includes(q.window)) return `Query "${q.label}": unknown "window": ${String(q.window).slice(0, 30)}. Use ${Q_WINDOWS.join(', ')}.`;
  }
  const otherClock = spec.queries.find((q: Dict) => q && q.clock !== undefined && !['local', 'utc'].includes(q.clock));
  if (otherClock) return `Query "${otherClock.label}": "clock" must be "local" or "utc", matching the time zone of its date-time column.`;
  if (spec.period === undefined) {
    const x = spec.queries.find((q: any) => q && NEW_VARS.test(read(q)));
    if (x) return `Query "${x.label}" uses {{from}} / {{to}}, but spec.json has no "period" block.`;
    return null;
  }
  const p = spec.period;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return '"period" must be an object: { "window", "until", "history", "compare" }.';
  if (!applies(spec)) return '"period" is only for reports whose queries read a connection.';
  const unknownKey = Object.keys(p).find((k) => !['window', 'until', 'history', 'compare', 'tz', 'max_lag_minutes'].includes(k));
  if (unknownKey) return `"period" has an unknown field: ${unknownKey.slice(0, 30)}.`;
  if (!Q_WINDOWS.includes(p.window) || p.window === 'lookup') return `"period.window" must be one of ${WINDOWS.join(', ')}, state.`;
  if (p.until !== undefined && !UNTILS.includes(p.until)) return `"period.until" must be one of ${UNTILS.join(', ')}.`;
  if (p.history !== undefined && typeof p.history !== 'boolean') return '"period.history" must be true or false.';
  if (p.compare !== undefined && !COMPARES.includes(p.compare)) return `"period.compare" must be one of ${COMPARES.join(', ')}.`;
  if (p.tz !== undefined && !T.valid(p.tz)) return '"period.tz" must be a time zone name such as "America/New_York" or "Europe/Berlin".';
  if (p.max_lag_minutes !== undefined && !(Number.isInteger(p.max_lag_minutes) && p.max_lag_minutes >= 1 && p.max_lag_minutes <= 43200)) return '"period.max_lag_minutes" must be a whole number of minutes, 1 to 43200.';
  if (p.max_lag_minutes !== undefined && !spec.queries.some((q: Dict) => q && q.time)) return '"period.max_lag_minutes" needs at least one query with "time" to determine the latest date in the data.';
  const direct = spec.queries.find((q: Dict) => q && q.mode === 'direct');
  if (direct && untilOf(spec) !== 'now') return `Query "${direct.label}" is "direct" (read when the report is opened). "period.until" must be "now".`;
  for (const q of spec.queries) {
    if (!q) continue;
    const w = windowOf(spec, q), t = read(q);
    if ((w === 'state' || w === 'lookup') && NEW_VARS.test(t)) return `Query "${q.label}" is declared "${w}" (no dates), but it uses {{from}} / {{to}}.`;
    if (/\{\{\s*prev_(from|to)/.test(t) && (!p.compare || p.compare === 'none')) return `Query "${q.label}" uses {{prev_from}} / {{prev_to}}, but "period.compare" is not set.`;
    // A promise the query cannot keep: «old dates can be refreshed», yet nothing in the query depends on the date. Only
    // checked where the text is known (a .sql file, a range or a path); a query written as code checks itself.
    const known = sql ? !(q.file && !/\.sql$/.test(q.file)) : !q.file;
    if (history(spec) && q.connection && w !== 'lookup' && known && !DATE_VARS.test(t)) {
      return `Query "${q.label}" does not filter by date ({{from}} / {{to}}). Refreshing a past date would show today's numbers with an old label. `
        + 'Filter it by date, declare it "window": "state" (the source provides only its current state) or "lookup" (a list without dates), or set "period.history" to false.';
    }
  }
  if (spec.suggest !== undefined) {
    const s = spec.suggest;
    if (!s || typeof s !== 'object' || (s.times !== undefined && !(Array.isArray(s.times) && s.times.length && s.times.length <= MAX_TIMES && s.times.every((x: string) => TIME_RE.test(x))))
      || (s.on !== undefined && !['daily', 'monthly'].includes(s.on)) || (s.keep !== undefined && !['day', 'run'].includes(s.keep))) {
      return '"suggest" must have the form { "times": ["07:00"], "on": "daily" | "monthly", "keep": "day" | "run" }.';
    }
  }
  return null;
}

/** The newest period a run started at `now` (epoch ms) can produce. */
function keyNow(spec: any, now?: number | undefined) {
  const t = local(now || Date.now(), tzOf(spec)), [y, m] = ymd(t), u = untilOf(spec);
  if (u === 'yesterday') return dayOf(t - DAY);
  if (u === 'last_month') return dayOf(at(y, m, 0));
  return dayOf(t);
}
/** The period a picked date belongs to: month reports move to the end of that month. */
function snap(spec: any, key: string) {
  if (untilOf(spec) !== 'last_month') return key;
  const [y, m] = ymd(keyMs(key));
  return dayOf(at(y, m, lastDom(y, m)));
}

/** The same day one step earlier, clamped to the end of a shorter month. `whole`: a closed month is compared with the whole
 *  month before it (30 November → 31 October), not with its first 30 days. */
function shiftDay(t: number, how: string, whole?: any) {
  const [y, m, d] = ymd(t);
  if (how === 'previous_day') return t - DAY;
  if (how === 'previous_week') return t - 7 * DAY;
  const back = how === 'previous_year' ? 12 : 1, x = new Date(at(y, m - back, 1)), Y = x.getUTCFullYear(), M = x.getUTCMonth();
  return at(Y, M, whole && d === lastDom(y, m) ? lastDom(Y, M) : Math.min(d, lastDom(Y, M)));
}
/** Dates one query reads for period `key`. `now` = when the run started (its cut-off when the period is today).
 *  → { window, from, to, prevFrom, prevTo, running } in local ms; from / to null when the window has none. `to` is exclusive. */
function range(spec: Dict, q: any, key: string, now: number) {
  const w = windowOf(spec, q) || 'all', D = keyMs(key), [y, m] = ymd(D), tz = tzOf(spec), t = local(now || Date.now(), tz);
  const r: Dict = { tz, utc: !!(q && q.clock === 'utc'), window: w, from: null, to: null, prevFrom: null, prevTo: null, running: false };
  if (w === 'state' || w === 'lookup') return r;
  const cut = untilOf(spec) === 'now' && key === dayOf(t);
  r.to = cut ? Math.floor(t / 1000) * 1000 : D + DAY;
  r.from = ({ day: D, week: D - ((new Date(D).getUTCDay() + 6) % 7) * DAY, month: at(y, m, 1), quarter: at(y, m - (m % 3), 1), year: at(y, 0, 1),
    '7_days': D - 6 * DAY, '30_days': D - 29 * DAY, '12_months': at(y, m - 11, 1), all: null } as Dict)[w];
  const end = ({ day: D + DAY, week: r.from + 7 * DAY, month: at(y, m + 1, 1), quarter: at(y, m - (m % 3) + 3, 1), year: at(y + 1, 0, 1) } as Dict)[w];
  r.running = end !== undefined && r.to < end;
  const how = declared(spec) && spec.period.compare;
  if (how && how !== 'none' && r.from !== null) {
    r.prevFrom = shiftDay(r.from, how);
    r.prevTo = shiftDay(D, how, !cut && ['month', 'quarter', 'year'].includes(w)) + (cut ? r.to - D : DAY);
  }
  return r;
}

/** The dates one query is ABOUT: its range, or the compared stretch when that is all it reads (see mark). */
function about(spec: any, q: Dict, key: string, now: any) {
  const r = range(spec, q, key, now);
  return q && q.compared && r.prevTo !== null ? Object.assign({}, r, { from: r.prevFrom, to: r.prevTo, prevFrom: null, prevTo: null, running: false }) : r;
}

/** SQL placeholders of one query. Three spellings of the same moment, because sources store time differently:
 *  {{from}} «YYYY-MM-DD HH:MM:SS» on the report's clock — in UTC when the query says its column is («clock»: «utc», a column without
 *  a time zone that holds UTC) · {{from_date}} a date (with {{to_date}} the day AFTER the last one) · {{from_utc}} ISO with Z. */
function vars(r: Dict) {
  const o: Dict = {};
  const put = (n: string, t: number | null | undefined, isEnd?: any) => {
    if (t === null || t === undefined) return;
    o[n] = iso(r.utc ? T.toUtc(t, r.tz) : t).slice(0, 19).replace('T', ' ');
    o[`${n}_date`] = dayOf(isEnd && t % DAY ? t - (t % DAY) + DAY : t);
    o[`${n}_utc`] = iso(T.toUtc(t, r.tz)).slice(0, 19) + 'Z';
  };
  if (r.to === null) return o;
  put('from', r.from === null ? Date.UTC(1900, 0, 1) : r.from); put('to', r.to, true);
  put('prev_from', r.prevFrom); put('prev_to', r.prevTo, true);
  return o;
}

// ── what the source really returned ───────────────────────────────────────────
/** One value → { t (local ms), p: 'month' | 'day' | 'minute' } or null. */
function parse(v: string | number | Date | null | undefined, tz?: any, utc?: any) {
  const s = v instanceof Date ? v.toISOString() : String(v == null ? '' : v).trim();
  let m = /^(\d{4})-(\d{2})$/.exec(s);
  if (m) return { t: at(+m[1], +m[2] - 1, 1), p: 'month' };
  m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|UTC|[+-]\d{2}:?\d{0,2})?)?$/.exec(s);
  if (!m || isNaN(keyMs(m[1]))) return null;
  if (!m[2]) return { t: keyMs(m[1]), p: 'day' };
  const z = m[4] || (utc ? 'Z' : '');        // utc: the column does not say it, the package does
  let t = Date.parse(`${m[1]}T${m[2]}:${m[3] || '00'}Z`);
  if (isNaN(t)) return null;
  if (z) {
    const k = /^([+-])(\d{2}):?(\d{2})?$/.exec(z);
    t = local(t - (k ? (k[1] === '-' ? -1 : 1) * (+k[2] * 60 + (+k[3] || 0)) * 60000 : 0), tz);
  }
  return { t, p: 'minute', z: !!z };
}
const show = (t: number | null, p: string) => (p === 'month' ? iso(t).slice(0, 7) : p === 'day' ? dayOf(t) : iso(t).slice(0, 16));
/** First and last date in a query's rows: its "time" column, with an optional result column `data_until` (the real last
 *  moment, for rows already grouped by month). → { from, until, precision } as text, or null when there is nothing to read. */
function measure(rows: any[], q: Dict, tz: any) {
  if (!Array.isArray(rows) || !rows.length || !q) return null;
  // Dates kept in a column with a time zone come back as midnight UTC: they are days, not 07:00 here and not the evening before
  // in America.
  const utc = q.clock === 'utc', MIDNIGHT = /[T ]00:00(:00(\.0+)?)?\s*(Z|UTC|\+00(:?00)?)?$/;
  const textOf = (v: any) => (v instanceof Date ? v.toISOString() : String(v == null ? '' : v).trim());
  const hasZone = (s: string) => utc || /(Z|UTC|\+00(:?00)?)$/.test(s);
  const vs = q.time ? rows.map((r) => textOf(r[q.time])).filter(Boolean) : [];
  const utcDays = vs.length > 0 && vs.every((s) => MIDNIGHT.test(s) && hasZone(s));
  const dayOf = (v: any) => (utcDays ? parse(textOf(v).slice(0, 10)) : parse(v, tz, utc));
  let min = null, hi = null, p = 'minute', firsts = true, n = 0; const rank: Dict = { month: 0, day: 1, minute: 2 };
  if (q.time) for (const r of rows) {
    const x = dayOf(r[q.time]); if (!x) continue;
    n++; if (min === null || x.t < min) min = x.t; if (hi === null || x.t > hi) hi = x.t;
    if (rank[x.p] < rank[p]) p = x.p;
    if (x.p === 'minute' ? x.t % DAY : false) firsts = false;
    if (new Date(x.t).getUTCDate() !== 1) firsts = false;
  }
  // Midnights only = dates stored in a date-time column; the 1st of several months only = rows grouped by month.
  if (n && p === 'minute' && min! % DAY === 0 && hi! % DAY === 0 && rows.every((r) => { const x = dayOf(r[q.time]); return !x || x.t % DAY === 0; })) p = 'day';
  if (n && p !== 'month' && firsts && min !== hi) p = 'month';
  let u = null;
  if ('data_until' in rows[0]) for (const r of rows) { const s = textOf(r.data_until), x = MIDNIGHT.test(s) && hasZone(s) ? parse(s.slice(0, 10)) : parse(s, tz, utc); if (x && (!u || x.t > u.t)) u = x; }
  if (u && u.p === 'minute' && u.t % DAY === 0) u.p = 'day';
  if (!n && !u) return null;
  // "time" set to data_until itself (an easy mistake): the earliest LAST day of a group is not where the data starts, so say nothing.
  return { from: n && q.time !== 'data_until' ? show(min, p) : '', until: u ? show(u.t, u.p) : show(hi, p), precision: u ? u.p : p };
}

/** Days between the last day of data and the last day a run made now would cover. 0 = up to date; null = not measured. */
function behind(info: Dict, now?: any) {
  if (!info || !info.dataUntil) return null;
  const want = keyNow({ queries: [{ connection: 'x' }], period: { until: info.until || 'now', tz: info.tz } }, now);
  const x = parse(info.dataUntil); if (!x) return null;
  const last = x.p === 'month' ? at(ymd(x.t)[0], ymd(x.t)[1] + 1, 0) : keyMs(dayOf(x.t));
  return Math.max(0, Math.round((keyMs(want) - last) / DAY));
}

// ── words and the block embedded in the page ──────────────────────────────────
const dmy = (s: any) => { const d = String(s).slice(0, 10).split('-').reverse().join('/'); return s.length > 10 ? `${d} ${s.slice(11, 16)}` : d; };
const isoLocal = (t: number | null, tz: any) => {
  const o = Math.round((t! - T.toUtc(t, tz)) / 60000), a = Math.abs(o);
  return `${iso(t).slice(0, 19)}${o < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
};
/** Plain dates of one range, for people: the last day INCLUDED, with the time when the range stops mid-day — unless the
 *  source only keeps dates, where a time would promise something the data cannot show. */
function words(r: Dict, dateOnly: boolean) {
  if (r.window === 'state') return 'the state of the source at run time';
  if (r.window === 'lookup') return 'a list without dates';
  const end = r.to % DAY ? dmy(dateOnly ? dayOf(r.to) : iso(r.to)) : dmy(dayOf(r.to - DAY));
  return r.from === null ? `all data up to ${end}` : `${dmy(dayOf(r.from))} → ${end}`;
}
/** Everything a page must know about its own data. `got`: { label: { from, until, precision } } from measure(). */
function payload(spec: Dict, ver: any, readAt: number, got: any, asOf?: any) {
  if (!applies(spec)) return null;
  got = got || {};
  const key = dayPart(ver), cut = asOf || readAt;                // asOf = the moment the run stands for (10:00), readAt = when it really ran
  const tz = tzOf(spec), read = local(readAt, tz), p: Dict = { v: 1, key: ver, readAt: isoLocal(read, tz), declared: declared(spec) };
  if (tz !== T.APP) p.tz = tz;
  const qOf = (k: string) => spec.queries.find((x: Dict) => x.label === k), us = Object.keys(got).filter((k) => got[k] && got[k].until && !(qOf(k) || {} as Dict).compared);
  if (us.length) {
    // The main numbers decide; several sources that stop at different days → the earliest end is the honest one.
    const main = us.filter((k) => { const q = qOf(k); return q && !q.window; });
    // One query may read both stretches (from last year to now) so the page can compare: its own range starts later. Not when
    // everything it found is older than that range (a source that stopped): then the dates found are the truth to show.
    const rangeOf = (k: string) => { const g = got[k], r = p.declared ? range(spec, qOf(k), key, cut) : null, x = g.from && parse(g.from), y = parse(g.until); return r && r.from !== null && x && x.t < r.from && y!.t >= r.from ? Object.assign({}, g, { from: dayOf(r.from) }) : g; };
    const ds = (main.length ? main : us).map(rangeOf), endOf = (g: Dict) => { const x = parse(g.until); return x!.p === 'month' ? at(ymd(x!.t)[0], ymd(x!.t)[1] + 1, 0) : x!.t; };
    const last = ds.slice().sort((a, b) => endOf(a) - endOf(b))[0];
    p.dataFrom = ds.map((g) => g.from).filter(Boolean).sort()[0] || ''; p.dataUntil = last.until;
  }
  if (p.declared) {
    p.until = untilOf(spec); p.window = spec.period.window; p.history = history(spec);
    const r = range(spec, null, key, cut);
    const out = (x: Dict) => (x.to === null ? { window: x.window } : { window: x.window, from: x.from === null ? null : isoLocal(x.from, tz), to: isoLocal(x.to, tz) });
    p.main = out(r); p.running = r.running;
    if (r.prevTo !== null) p.compare = { from: isoLocal(r.prevFrom, tz), to: isoLocal(r.prevTo, tz), how: spec.period.compare };
    p.queries = {};
    spec.queries.forEach((q: Dict) => { p.queries[q.label] = Object.assign(out(about(spec, q, key, cut)), q.compared ? { compared: true } : {}, got[q.label] ? (got[q.label].empty ? { empty: true } : { dataFrom: got[q.label].from, dataUntil: got[q.label].until }) : {}); });
  } else if (us.length) {
    p.queries = {}; us.forEach((k) => { p.queries[k] = { dataFrom: got[k].from, dataUntil: got[k].until }; });
  }
  // Every query that names its dates came back empty (the compared ones aside).
  const askable = spec.queries.filter((q: Dict) => q.time && !q.compared && got[q.label]);
  if (!us.length && askable.length && askable.every((q: Dict) => got[q.label].empty)) { p.empty = true; if (p.declared && spec.period.max_lag_minutes) p.partial = true; }
  // The run stands for 10:00 but the source had nothing after 08:40: say so, and let the scheduler try again.
  const lag = p.declared && spec.period.max_lag_minutes, u = lag && p.dataUntil && p.main.to && parse(p.dataUntil);
  if (u) {
    const end = u.p === 'minute' ? u.t : u.p === 'day' ? u.t + DAY : at(ymd(u.t)[0], ymd(u.t)[1] + 1, 1);
    if (Date.parse(p.main.to.slice(0, 19) + 'Z') - end > lag * 60000) p.partial = true;
  }
  p.text = line(p);
  return p;
}
/** «Data 01/12/2026 → 19/12/2026 10:00 · so far · read 19/12/2026 10:02» — the line every page shows. */
function line(p: any) {
  const read = `read ${dmy(p.readAt)}${p.tz ? ` (${T.name(p.tz)})` : ''}`;
  if (p.window === 'state') return `State of the source when ${read}`;
  const monthText = (s: any) => (s.length === 7 ? `${s.slice(5)}/${s.slice(0, 4)}` : dmy(s));
  if (p.dataUntil) return `Data ${p.dataFrom ? `${monthText(p.dataFrom.slice(0, 10))} → ` : 'up to '}${monthText(p.dataUntil)}${p.partial ? ' · partial' : ''}${p.running ? ' · to date' : ''} · ${read}`;
  if (p.empty && (!p.declared || !p.main.to)) return `No data found · ${read}`;
  if (!p.declared) return `Refreshed ${dmy(p.readAt)} · data range not declared`;
  const to = Date.parse(p.main.to.slice(0, 19) + 'Z'), from = p.main.from;
  return `${p.empty ? 'No data for' : 'Data'} ${from ? `${dmy(from.slice(0, 10))} → ` : 'up to '}${to % DAY ? dmy(p.main.to) : dmy(dayOf(to - DAY))}${p.running ? ' · to date' : ''} · ${read}`;
}

/** Sentences for the person who refreshes or publishes, from the same rule the run uses. `info` = what an earlier run found. */
function plan(spec: Dict, key: string, now: number | undefined, info: Dict) {
  if (!declared(spec)) return null;
  const days = (q: Dict) => { const x = ((info && info.queries) || {} as Dict)[q.label]; return !!(x && x.dataUntil && x.dataUntil.length <= 10); };
  return spec.queries.map((q: Dict) => ({ label: q.label, window: windowOf(spec, q), reads: (q.compared ? 'comparison: ' : '') + words(about(spec, q, key, now), days(q)) }));
}
const SAY: Dict = { day: 'the start of that day', week: 'Monday of that week', month: 'the 1st of the month', quarter: 'the start of the quarter', year: '1 January',
  '7_days': '7 days', '30_days': '30 days', '12_months': '12 months', all: 'the first record', state: '' };
function summary(spec: Dict, now?: number | undefined, info?: any) {
  if (!declared(spec)) return null;
  const p = spec.period, u = untilOf(spec), key = keyNow(spec, now), h = history(spec), days = /^\d/.test(p.window);
  const end = ({ now: 'the time of the run', yesterday: 'the end of the previous day', last_month: 'the end of the previous month' } as Dict)[u];
  const reads = p.window === 'state' ? 'the state of the source at run time' : days ? `the last ${SAY[p.window]}, up to ${end}` : `${SAY[p.window]} → ${end}`;
  const old = h ? 'can be refreshed: data is read again from the current source' : 'cannot be refreshed: the source provides only its current state';
  const how = p.compare && p.compare !== 'none' ? `the same range one ${p.compare.replace('previous_', '')} earlier` : '';
  return { reads, pastDates: old, compare: how, example: { when: now || Date.now(), key, queries: plan(spec, key, now, info) }, suggest: spec.suggest || null };
}

/** Advice on a package that is accepted: → [{ say, fix }]. `say` = what readers of the report will notice, for the person who
 *  publishes; `fix` = the same for whoever wrote the package. `html` = the builder page, '' when Dixi's own is used. */
function advice(spec: Dict, html: string) {
  const out: any[] = [], add = (say: string, fix: string) => out.push({ say, fix });
  if (!applies(spec)) return out;
  if (!declared(spec)) add('The report does not say which dates it covers. Readers will see "data range not declared".', 'No reporting period is defined in spec.json ("period"). The report will show "data range not declared".');
  else if (!spec.queries.some((q: Dict) => q.time) && spec.period.window !== 'state') add('Readers cannot see how recent the data is.', 'No query declares its date column ("time"). The latest date in the data cannot be shown.');
  if (html) {
    if (!/data-dixi=["']?period|DIXI_PERIOD/.test(html)) add('The page does not show which dates its data covers.', 'The page does not show its data range. Add <span data-dixi="period"></span> to the header.');
    if (/new Date\(\s*\)|Date\.now\(\)/.test(html)) add('The page shows today\'s date instead of the date of its data, so an old report looks current.', 'The page uses today\'s date (new Date()) and will show an incorrect period when opened later. Use dates from the data or window.DIXI_PERIOD.');
  }
  return out;
}
/** The advice for an AI or a developer, as text. */
const warnings = (spec: any, html: any) => advice(spec, html).map((x) => x.fix);

// ── schedule: which runs a day has (cockpit-core/schedule.js scheduleOf → the four rules) ───
const RULES = ['daily', 'weekly', 'monthly', 'dates'];
/** Run times of the day `t` (local ms) under schedule `s`, e.g. ['10:00', '15:00']; the same time in two rules runs once. */
function slots(s: Dict, t: any) {
  const d = new Date(t), dom = d.getUTCDate(), last = lastDom(d.getUTCFullYear(), d.getUTCMonth()), out: any[] = [];
  for (const k of RULES) {
    const l = s && s[k];
    if (!l || !l.enabled) continue;
    // The 31st of a shorter month runs on its last day.
    const on = k === 'daily' || (k === 'weekly' ? l.dows.includes(d.getUTCDay() || 7) : k === 'monthly' ? l.doms.some((n: number) => Math.min(n, last) === dom) : l.list.includes(dayOf(t)));
    if (on) out.push(...(l.times && l.times.length ? l.times : [l.time]));
  }
  return [...new Set(out)].sort();
}
/** What happens to the runs of one day: 'run' = each is kept, 'day' = the last one counts. Several times a day are a log
 *  unless somebody says otherwise. */
const keepOf = (s: Dict) => (s && (s.keep === 'run' || s.keep === 'day') ? s.keep : RULES.some((k) => s && s[k] && s[k].enabled && (s[k].times || []).length > 1) ? 'run' : 'day');

export { applies, declared, history, mark, about, check, keyNow, snap, range, vars, parse, measure, behind, payload, line, words, plan, summary, warnings, advice,
  windowOf, untilOf, dayPart, timePart, verName, verKey, times, slots, keepOf, VER_RE, TIME_RE, MAX_TIMES, KEY_RE, WINDOWS, Q_WINDOWS, UNTILS, COMPARES, DATE_VARS, DAY, tzOf, local, epoch };
