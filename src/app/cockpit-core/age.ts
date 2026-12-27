// cockpit-core/age.ts — is the data of a report old? It depends on how often the report comes: a monthly report published for
// November is up to date all through December, a daily one is late after a few days. Pure functions, no ledger, no clock.

import type { Dict } from '../types/core.js';
const DAY = 86400000;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (s: any) => Date.parse(String(s).slice(0, 10) + 'T00:00:00Z');
const dmy = (s: any) => String(s).slice(0, 10).split('-').reverse().join('/');
/** «12 Dec», with the year when it is another one. */
const dayText = (s: any, today: any) => `${Number(s.slice(8, 10))} ${MON[Number(s.slice(5, 7)) - 1]}${s.slice(0, 4) === String(today).slice(0, 4) ? '' : ' ' + s.slice(0, 4)}`;
const monthNo = (s: any) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7));

/** Days (or, for a file uploaded for a month / quarter, months) after which the badge turns yellow, then red. */
const LIMITS: Dict = { day: [2, 7], week: [8, 14], month: [33, 45], quarter: [95, 110] };
const MONTHS: Dict = { month: [1, 2], quarter: [5, 8] };

/** How often a report comes. A report Dixi refreshes: from its schedule. A file uploaded by hand has no schedule: from the
 *  distance between its periods. With a single period: the first of a month is a monthly report (the upload form asks for that day),
 *  any other day says nothing about the next one — «once», and such a report is never called late. */
function cadence(external: any, sched: any, periods: any) {
  if (!external) {
    if (!sched || !sched.enabled || sched.daily.enabled || (sched.dates && sched.dates.enabled)) return 'day';
    if (sched.weekly.enabled) return sched.weekly.dows.length > 2 ? 'day' : 'week';
    return sched.monthly.enabled && sched.monthly.doms.length === 1 ? 'month' : sched.monthly.enabled ? 'week' : 'day';
  }
  const ds = [...new Set<any>((periods || []).map((p: any) => String(p).slice(0, 10)))].sort().slice(-7);
  if (ds.length < 2) return !ds.length ? 'day' : ds[0].endsWith('-01') ? 'month' : 'once';
  const gaps = ds.slice(1).map((d, i) => Math.round((day(d) - day(ds[i])) / DAY)).sort((a, b) => a - b), usual = gaps[Math.floor((gaps.length - 1) / 2)];
  return usual >= 80 ? 'quarter' : usual >= 26 ? 'month' : usual >= 6 ? 'week' : 'day';
}

/** → { state: ok | warn | old | none, days, text, tip, every, late } or null when nothing is published. `fresh` = measured from the data (periods.js freshOf). */
function age({ external, every, period, fresh, today }: Dict) {
  if (!period) return null;
  if (fresh && fresh.empty) return { state: 'old', days: null, text: 'No data found', tip: fresh.text, every, late: true };
  const n = Math.max(0, Math.round((day(today) - day(period)) / DAY));
  if (!Number.isFinite(n)) return null;
  if (external && MONTHS[every]) {
    const m = monthNo(today) - monthNo(period), state = m <= MONTHS[every][0] ? 'ok' : m <= MONTHS[every][1] ? 'warn' : 'old', y = period.slice(0, 4), k = Number(period.slice(5, 7)) - 1;
    return { state, days: n, text: every === 'month' ? `${MON[k]} ${y}` : `Q${Math.floor(k / 3) + 1} ${y}`, tip: `Published period ${dmy(period)}`, every, late: state === 'old' };
  }
  if (every === 'once') return { state: 'none', days: n, text: `Data of ${dayText(period, today)}`, tip: `Published period ${dmy(period)}`, every, late: false };
  const d = fresh ? fresh.behind : n, [ok, warn] = LIMITS[every], state = d <= ok ? 'ok' : d <= warn ? 'warn' : 'old';
  // After two months nobody counts days: «1184 days behind» is «Data to Sep 2023». A file made elsewhere is known by its day.
  const last = new Date(day(today) - d * DAY).toISOString();
  const text = d > 60 ? `Data to ${MON[Number(last.slice(5, 7)) - 1]} ${last.slice(0, 4)}` : external && d > 1 ? `Data of ${dayText(period, today)}` : fresh ? (d === 0 ? 'Up to date' : d === 1 ? '1 day behind' : `${d} days behind`) : d === 0 ? 'Today' : d === 1 ? 'Yesterday' : `${d} days`;
  const tip = fresh ? fresh.text : d === 0 ? `Data is for today · published period ${dmy(period)}` : `Data is ${d} ${d === 1 ? 'day' : 'days'} old · published period ${dmy(period)}`;
  return { state, days: d, text, tip, every, late: every === 'day' ? d > 14 : state === 'old' };
}

export { cadence, age };
