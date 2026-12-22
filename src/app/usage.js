// usage.js — «Which reports are used, and by whom?» (UI review 14.12.2026).
//
// GET /_usage?days=7|30|90   admin: opens / viewers / reports opened with the previous period, opens per day,
//                            every report (incl. never opened), every viewer, and the recent opens that went wrong
//                            or were slow.
// GET /_activity?id=<report> the report's editors and owner: its recent runs, who opened it in the last 30 days,
//                            its latest error — so an owner can check their report without being an admin.
//
// Reads two ledgers the cockpit already keeps: usage.json (per day × report × person, 120 days, plus the latest
// 300 opens in detail) and builds.json (the latest runs). Nothing new is stored here.
'use strict';

const RT = require('./runtimes.js');
let ctx = null;   // { cockpit, isAdmin, reports(), shareNames() }
const DAY_MS = 86400000;
const SLOW_MS = 3000;          // an open slower than this is «slow»

function init(c) { ctx = c; }

const today = () => require('./tz.js').day(Date.now());
const daysBack = (d, n) => new Date(Date.parse(d) - n * DAY_MS).toISOString().slice(0, 10);
const baseIdOf = (id) => String(id || '').replace(/-preview$/, '');

/** Who opened: a person, a guest (public page, not signed in) or a share link. */
function person(ai) {
  const a = String(ai || '').toLowerCase();
  if (a.startsWith('link:')) {
    const linkId = a.slice(5), linkName = (ctx.shareNames && ctx.shareNames()[linkId]) || '';
    return { key: a, kind: 'link', label: 'Share link' + (linkName ? ` · ${linkName}` : '') };
  }
  if (a.split('@')[0] === 'guest') return { key: 'guest', kind: 'guest', label: 'Guests (not signed in)' };
  return { key: a, kind: 'user', label: a };
}
function reportTitles() {
  const m = {};
  for (const r of ctx.reports()) {
    if (r.preview) continue;
    m[r.id] = { code: ctx.cockpit.codeOf(r.id), title: (ctx.cockpit.titleOf && ctx.cockpit.titleOf(r.id)) || r.title || r.id };
  }
  return m;
}
/** Sum the per-day ledger over [from, to] (inclusive, YYYY-MM-DD). */
function summarize(day, from, to, onlyId) {
  const o = { opens: 0, reports: {}, people: {}, perDay: {} };
  for (const d of Object.keys(day || {})) {
    if (d < from || d > to) continue;
    for (const id0 of Object.keys(day[d] || {})) {
      const id = baseIdOf(id0);
      if (onlyId && id !== onlyId) continue;
      for (const ai of Object.keys(day[d][id0] || {})) {
        const n = Number(day[d][id0][ai]) || 0, p = person(ai);
        o.opens += n;
        o.perDay[d] = (o.perDay[d] || 0) + n;
        const r = o.reports[id] || (o.reports[id] = { opens: 0, people: new Set(), last: '' });
        r.opens += n; r.people.add(p.key); if (d > r.last) r.last = d;
        const q = o.people[p.key] || (o.people[p.key] = Object.assign({ opens: 0, reports: new Set(), last: '' }, p));
        q.opens += n; q.reports.add(id); if (d > q.last) q.last = d;
      }
    }
  }
  return o;
}
function dailyRows(from, to, perDay) {
  const ds = [];
  for (let d = from; d <= to; d = daysBack(d, -1)) ds.push({ date: d, opens: perDay[d] || 0 });
  return ds;
}

/** The refreshes of a period: per day, and per report with the heaviest first. Previews and deleted reports are left out. */
function refreshes(from, to, linkName) {
  const tz = require('./tz.js'), all = (ctx.cockpit.buildLog() || []).filter((x) => linkName[x.id]);
  const ds = all.map((x) => ({ id: x.id, day: tz.day(x.xong || x.batDau), ms: RT.ms(x), at: x.xong || x.batDau, ok: x.ket === 'ok', bad: x.ket !== 'ok' && x.ket !== 'dung' })).filter((x) => x.day >= from && x.day <= to);
  const brief = (a) => { const ok = a.filter((x) => x.ok).map((x) => x.ms); return { runs: a.filter((x) => x.ok || x.bad).length, errors: a.filter((x) => x.bad).length, median: RT.median(ok), slowest: ok.length ? Math.max(...ok) : null }; };
  const daily = dailyRows(from, to, {}).map((d) => { const a = ds.filter((x) => x.day === d.date); return { date: d.date, ms: a.reduce((n, x) => n + x.ms, 0), runs: a.length, errors: a.filter((x) => x.bad).length }; });
  const reports = [...new Set(ds.map((x) => x.id))].map((id) => { const a = ds.filter((x) => x.id === id);
    return Object.assign({ id, code: linkName[id].code, title: linkName[id].title, total: a.reduce((n, x) => n + x.ms, 0), last: a[a.length - 1].at }, brief(a)); })
    .sort((a, b) => (b.median || 0) - (a.median || 0) || b.total - a.total);
  return Object.assign({ daily, reports, oldest: all.length ? tz.day(all[0].xong || all[0].batDau) : '' }, brief(ds));
}

function usage(days) {
  const openLog = ctx.cockpit.openLog(), to = today(), from = daysBack(to, days - 1);
  const pTo = daysBack(from, 1), pFrom = daysBack(pTo, days - 1);
  const cur = summarize(openLog.ngay, from, to), prev = summarize(openLog.ngay, pFrom, pTo);
  const g30 = summarize(openLog.ngay, daysBack(to, 29), to);
  const linkName = reportTitles();
  const viewers = (o) => Object.values(o.people).filter((p) => p.kind === 'user').length;
  const reports = Object.keys(linkName).map((id) => {
    const r = cur.reports[id];
    return { id, code: linkName[id].code, title: linkName[id].title, opens: r ? r.opens : 0, viewers: r ? r.people.size : 0,
      last: (g30.reports[id] || r || {}).last || '', idle30: !g30.reports[id],
      people: r ? [...r.people].map((k) => ({ key: k, label: (cur.people[k] || person(k)).label, kind: (cur.people[k] || person(k)).kind })) : [] };
  }).sort((a, b) => b.opens - a.opens || a.code.localeCompare(b.code));
  const people = Object.values(cur.people).map((p) => ({ key: p.key, kind: p.kind, label: p.label, opens: p.opens, reports: p.reports.size, last: p.last }))
    .sort((a, b) => b.opens - a.opens);
  // Opens that need a look: not a normal 200/304, or slower than SLOW_MS. Technical fields stay for the detail row.
  const recent = (openLog.dong || []).slice().reverse().filter((x) => String(x.lucVN || '').slice(0, 10) >= from).slice(0, 300)
    .map((x) => {
      const id = baseIdOf(x.id), p = person(x.ai);
      const ok = x.status === 200 || x.status === 304;
      return { at: x.lucVN, id, code: (linkName[id] || {}).code || id.toUpperCase(), title: (linkName[id] || {}).title || id, who: p.label, kind: p.kind,
        ok, slow: (x.msXong || 0) > SLOW_MS, ms: x.msXong || 0, status: x.status, period: x.ky || '',
        tech: { encoding: x.encoding, bytes: x.bytes, cached: x.status === 304 } };
    });
  return {
    days, from, to, prevFrom: pFrom, prevTo: pTo, oldest: Object.keys(openLog.ngay || {}).sort()[0] || '',
    kpi: { opens: [cur.opens, prev.opens], viewers: [viewers(cur), viewers(prev)],
      reports: [Object.keys(cur.reports).length, Object.keys(prev.reports).length] },
    daily: dailyRows(from, to, cur.perDay), reports, people, runs: refreshes(from, to, linkName),
    problems: recent.filter((x) => !x.ok || x.slow), recent: recent.slice(0, 50),
  };
}

function activity(id) {
  const runLog = ctx.cockpit.openLog(), to = today(), from = daysBack(to, 29);
  const g = summarize(runLog.ngay, from, to, id);
  const mine = (ctx.cockpit.buildLog() || []).filter((x) => x.id === id), s = (ctx.state || {})[id] || {};
  const time = RT.stats(mine, Date.now(), s.phase === 'dang-dung' ? s.startedAt : 0), slow = new Map(time.runs.filter((r) => r.slow).map((r) => [r.at, r]));
  if (time.slow) time.slow.text = RT.slowText(time.slow);
  const runs = mine.slice(-15).reverse()
    .map((x) => ({ ms: RT.ms(x), slow: slow.has(x.xong || x.batDau) ? RT.slowText(slow.get(x.xong || x.batDau)) : '', at: x.xong || x.batDau, period: x.ky, sec: x.giay, by: x.by, ok: x.ket === 'ok', result: x.ket, error: x.loi }));
  const lastErr = runs.find((x) => !x.ok) || null;
  const recent = (runLog.dong || []).slice().reverse().filter((x) => baseIdOf(x.id) === id).slice(0, 15)
    .map((x) => ({ at: x.lucVN, who: person(x.ai).label, kind: person(x.ai).kind, ms: x.msXong || 0, period: x.ky || '' }));
  return { id, from, to, opens: g.opens, viewers: Object.values(g.people).filter((p) => p.kind === 'user').length,
    daily: dailyRows(from, to, g.perDay), runs, time, lastError: lastErr,
    people: Object.values(g.people).map((p) => ({ label: p.label, kind: p.kind, opens: p.opens, last: p.last })).sort((a, b) => b.opens - a.opens),
    recent };
}

function api(req, res, url, user) {
  const p = url.pathname;
  if (p !== '/_usage' && p !== '/_activity') return false;
  const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (req.method !== 'GET') return json(405, { error: 'Method not allowed.' }), true;
  if (p === '/_usage') {
    if (!ctx.isAdmin(user)) return json(403, { error: 'Only admins can open Usage.' }), true;
    const days = [7, 30, 90].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 30;
    return json(200, usage(days)), true;
  }
  const id = baseIdOf(url.searchParams.get('id'));
  if (!ctx.reports().some((r) => r.id === id)) return json(404, { error: 'No such report.' }), true;
  if (!ctx.cockpit.canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' }), true;
  return json(200, activity(id)), true;
}

module.exports = { init, api, usage, activity };
