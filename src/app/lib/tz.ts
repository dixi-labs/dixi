// tz.ts — the clock Dixi shows and schedules by.
//
// One time zone for the installation: DIXI_TZ, an IANA name («America/New_York», «Europe/Berlin») — daylight saving is then
// followed by itself. Without it, DIXI_TZ_OFFSET_MIN (a fixed number of minutes from UTC); without either, Vietnam. A report may
// carry its own zone («period.tz» in spec.json): its days, cut-offs and schedule follow that zone.
//
// «Local ms» below = a moment shifted so that getUTC* reads the local clock; toUtc brings it back.
import type { Dict } from '../types/core.js';
const VN = 'Asia/Ho_Chi_Minh', FIXED = /^([+-])(\d{2}):(\d{2})$/;
const dtf = new Map(), remembered = new Map();

function valid(tz: string) {
  if (typeof tz !== 'string' || !tz) return false;
  if (FIXED.test(tz)) return true;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; }
}
function appZone() {
  const z = String(process.env.DIXI_TZ || '').trim();
  if (z) { if (valid(z)) return z; console.log(`[tz] DIXI_TZ «${z.slice(0, 40)}» is not a time zone name such as Europe/Berlin — ignored`); }
  const raw = String(process.env.DIXI_TZ_OFFSET_MIN || '').trim(), m = Number(raw);
  if (!raw || !Number.isFinite(m) || Math.abs(m) > 840 || m === 420) return VN;
  const a = Math.abs(Math.round(m));
  return `${m < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}
const APP = appZone();

/** Offset from UTC at the moment `ms`, in ms. */
function off(ms: number | null, tz?: string | undefined) {
  tz = tz || APP;
  if (tz === VN) return 7 * 3600000;
  const f = FIXED.exec(tz);
  if (f) return (f[1] === '-' ? -1 : 1) * (Number(f[2]) * 60 + Number(f[3])) * 60000;
  const o = Math.floor(ms! / 900000), k = `${tz}|${o}`;          // zones only ever change on a quarter of an hour
  if (remembered.has(k)) return remembered.get(k);
  let d = dtf.get(tz);
  if (!d) { d = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }); dtf.set(tz, d); }
  const t = o * 900000, p: Dict = {};
  for (const x of d.formatToParts(new Date(t))) p[x.type] = Number(x.value);
  const r = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
  if (remembered.size > 5000) remembered.clear();
  remembered.set(k, r);
  return r;
}
const toLocal = (ms: number, tz?: any) => ms + off(ms, tz);
/** Local ms → real ms. A local time that daylight saving skips moves forward; one that happens twice means the first. */
function toUtc(t: number | null, tz?: any) { const g = t! - off(t! - off(t, tz), tz); return g + off(g, tz) === t ? g : t! - off(g, tz); }
/** Local clock of a moment as text: «2026-12-19T10:00:00.000Z» read without its Z. */
const text = (ms: number, tz?: any) => new Date(toLocal(ms, tz)).toISOString();
const day = (ms: number, tz?: any) => text(ms, tz).slice(0, 10);
/** «Vietnam time», «New York time», «UTC+02:00». */
function name(tz?: string | undefined) {
  tz = tz || APP;
  return tz === VN ? 'Vietnam time' : FIXED.test(tz) ? `UTC${tz}` : /^(Etc\/)?(UTC|GMT)$/.test(tz) ? 'UTC' : `${tz.split('/').pop()!.replace(/_/g, ' ')} time`;
}
/** Source of a browser function dixiOff(ms, tz) with the same answers, for Dixi's own pages. */
const CLIENT = `function dixiOff(ms,z){z=z||${JSON.stringify(APP)};ms=Number(ms);if(z==='${VN}')return 25200000;`
  + `var f=/^([+-])([0-9]{2}):([0-9]{2})$/.exec(z);if(f)return(f[1]==='-'?-1:1)*(f[2]*60+ +f[3])*60000;`
  + `var t=Math.floor(ms/900000)*900000,p={};new Intl.DateTimeFormat('en-US',{timeZone:z,hourCycle:'h23',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric'})`
  + `.formatToParts(new Date(t)).forEach(function(x){p[x.type]=+x.value});return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second)-t}`;

export { APP, VN, off, toLocal, toUtc, text, day, name, valid, CLIENT };
