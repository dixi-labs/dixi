// cockpit-core/snapshot.ts — everything the cockpit page shows this person, in one answer (/_cockpit).

import type { Dict, User } from '../types/core.js';
import extensions = require('../extensions.js');
import TZ = require('../lib/tz.js');
import liveDemo = require('../demo/livedemo.js');
import PERIOD = require('../reports/period.js');
import { ctx, books } from './books.js';
import { emptyTrash, trashOf } from './library.js';
import { codeOf, assignMissingCodes } from './labels.js';
import { typeOf, topicOf, iconOf, colorOf, dataOf, hostsOf } from './items.js';
import {
  DOMAIN_TEN, profileOf, startOf, ROLE_NAMES, listGroups, inGroup, grantsOf, roleText, canView, canEdit, runTextFor, canOwn, mayDraft, draftOwner, ownersOf, visibleReports, grantsMarkOf,
  hasVisited, visitorList,
} from './access.js';
import { listSets } from './workspaces.js';
import { EDITOR_PKG, versionList } from './packages.js';
import { MAX_PERIODS, listPeriods, activePeriod, activePath, oldBuilds, specOf, freshOf, isSnap } from './periods.js';
import AGE = require('./age.js');
import requests = require('./requests.js');
import { senderOf } from './approvals.js';
import { scheduleOf, nextRun } from './schedule.js';
import { appVersion, updateInfo } from './limits.js';

// ── data for the cockpit page ────────────────────────────────────────────────
function snapshot(user: User) {
  const admin = ctx.isAdmin(user), me = String((user && user.email) || '').trim().toLowerCase();
  const usedBy: Dict = {};                             // group → reports it opens
  const ruled = ctx.rls ? ctx.rls.counts() : null;   // reports with row rules, read once for the whole list
  assignMissingCodes();                                      // newly added reports get a code right away
  const reports = visibleReports(user).map((r: Dict) => {
    const s = runTextFor(user, r.id, ctx.state[r.id] || {}, ruled);
    const baseId = r.preview ? r.id.replace(/-preview$/, '') : r.id;
    const out: Dict = {
      id: r.id, ma: codeOf(r.id), title: r.title, preview: r.preview || null, isPreview: !!r.preview,
      external: !!r.external,
      goDuoc: !!(r.external || books.reportsBook.some((e: Dict) => e.id === r.id)),   // reports declared in reports.json cannot
      choKichHoat: !!(r.preview && books.pendingPkg[baseId]), draftV: r.preview ? (books.pendingPkg[baseId] || {} as Dict).v || '' : undefined,
      ghiChu: r.external ? String((books.external.filter((e: Dict) => e.id === r.id)[0] || {} as Dict).note || '') : '',
      phase: s.phase || 'chua-dung', phaseText: ctx.PHASE[s.phase] || '', step: s.step || '', error: s.error || '',
      // Since v78 each build PERIOD has its own record (state[id].chay[period]), because two periods of the same
      // report can run in parallel. The «building» strip must read here to know which period is running, for
      // how long, and which period the Stop button targets — `startedAt` outside is only the total for the whole
      // report, so it can no longer be used to time each run.
      chay: Object.keys(s.chay || {}).sort().map((k) => ({
        ky: k,
        startedAt: s.chay[k].startedAt || 0,
        peakMb: s.chay[k].peakMb || 0,
        step: String(s.chay[k].step || ''),
      })),
      builtAt: s.builtAt || 0, builtFor: s.builtFor || '', bytes: s.bytes || 0,
      buildSec: s.buildSec || 0, dataMb: s.dataMb || 0, builtPeakMb: s.builtPeakMb || 0,
      fresh: r.external ? null : freshOf(r.id),
      snap: isSnap(r.id),            // false = only the latest data, and links without ?period=
      activePeriod: activePeriod(r.id), periods: listPeriods(r.id), ready: !!activePath(r.id),
      // Report owner email only for people who can manage the report — public guests need not know who is behind it.
      chu: canEdit(user, baseId) ? ownersOf(baseId) : [],
      type: typeOf(r.id), topic: topicOf(r.id), data: dataOf(r.id),
      vai: roleText(user, baseId),
      canManage: canEdit(user, baseId),
      canOwn: canOwn(user, baseId),
    };
    // Addresses of the people behind a report are for those who work on it, not for viewers or public guests.
    if (!out.canManage) {
      out.periods = out.periods.map((x: Dict) => Object.assign({}, x, { nguon: '', by: '', lock: x.lock ? Object.assign({}, x.lock, { by: '' }) : null }));
      if (out.preview) out.preview = Object.assign({}, out.preview, { by: '' });
    }
    out.vaiText = (ROLE_NAMES as Dict)[out.vai] || '';
    if (out.type === 'app' || out.canManage) { out.icon = iconOf(r.id); out.color = colorOf(r.id); }        // of a report: what it would look like as an app, for the ✎ dialog
    if ((out.type === 'app' || out.canManage) && hostsOf(r.id).length) out.hosts = hostsOf(r.id);
    if (r.preview && out.canManage) out.mayDiscard = admin || [senderOf(baseId), draftOwner(baseId)].includes(me);
    if (out.choKichHoat && out.canManage && ctx.review) { try { out.approval = ctx.review.badge(baseId, user); } catch { out.approval = 'other'; } }
    // Old or not depends on how often the report comes (age.js); a draft is judged like the report it will be. An app without data has no age.
    out.age = out.data === 'none' ? null : AGE.age({ external: out.external, every: AGE.cadence(out.external, out.external ? null : scheduleOf(baseId), out.periods.map((p: Dict) => p.day)), period: out.activePeriod, fresh: out.fresh, today: ctx.vnDate() });
    // Memory cap (08.12.2026): level in force, level set by an admin, app default — only admins see/change it.
    if (admin && !r.external) {
      out.heap = { mb: ctx.heapOf ? ctx.heapOf(r.id) : 0, dat: Number(books.heaps[r.id]) || 0,
        goi: Number(r.heapMb) || 0, macDinh: ctx.HEAP_MB || 0, tran: ctx.HEAP_CEILING || 0 };
    }
    // Differences after a refresh that nobody has looked at (reportchecks.js): for the people who can do something about them.
    if (out.canManage && !r.preview && !r.external && ctx.sources && !(ctx.rls && ctx.rls.isOn(baseId, ruled) && ctx.rls.scopeFor(user, baseId))) { try { out.look = ctx.sources.issues(r.id).map((i: Dict) => i.title); } catch { /* no book yet */ } }
    if (out.canManage) {
      out.log = (s.log || []).join('\n');
      out.versions = (r.preview || r.external) ? null : versionList(r);
      out.quyen = r.preview ? null : grantsOf(baseId);
      out.rls = !r.preview && !!(ctx.rls && ctx.rls.isOn(baseId, ruled));
      out.quyenV = r.preview ? '' : grantsMarkOf(baseId);
      out.sched = (r.preview || r.external) ? null : scheduleOf(r.id);
      const live = (ctx.live && !r.external) ? ctx.live.info(r.id) : null;
      out.live = live && runTextFor(user, r.id, live, ruled);   // { ttl, at, ms, count, error } when the package has direct queries
      out.slots = out.sched ? ctx.slotsToday(r.id) : [];        // today's runs: [{ time, st, next }]
      out.next = out.sched ? nextRun(r.id) : null;
      out.mails = ctx.mailsOf ? ctx.mailsOf(baseId) : 0;        // e-mail deliveries set up for it: they live on the Schedule tab
      const z = PERIOD.tzOf(out.sched ? specOf(r.id) : null);
      if (z !== TZ.APP) out.tzName = TZ.name(z);
      out.backfill = r.external ? null : ctx.backfill.info(r.id);
      out.coSo = !!(specOf(r.id) || {} as Dict).log;
      out.old = r.external ? [] : oldBuilds(r.id);                // versions of past dates replaced in the last 30 days
    }
    return out;
  });
  for (const r of ctx.REPORTS) for (const g of grantsOf(r.id)) if (g.kieu === 'nhom') (usedBy[g.id] || (usedBy[g.id] = new Set<any>())).add(r.id);
  return {
    me: { email: user.email, name: profileOf(user.email).name || user.name || user.email, ssoName: user.name || '',
      isAdmin: admin, isGuest: !!(ctx.isGuest && ctx.isGuest(user)), isDemo: liveDemo.ON,
      profile: { name: profileOf(user.email).name || '', start: startOf(user.email) } },
    env: {
      rebuildAt: ctx.REBUILD_AT, maxPeriods: MAX_PERIODS, ephemeral: books.EPHEMERAL, today: ctx.vnDate(),
      connBy: String(process.env.DIXI_CONNECTIONS_BY || 'editors').trim().toLowerCase(),   // who may add connections (connectors.js)
      mayPackage: admin || EDITOR_PKG,                 // who may upload and publish report packages
      mayDraft: mayDraft(user),                        // who may send a new report as a draft: SQL and a page, no code for the server
      // Number of builds in flight and memory reserved — so the cockpit page can say why a
      // report is waiting instead of leaving people to guess.
      dangDung: ctx.building ? ctx.building() : null,
      // One run at a time, for the «Builds in flight» table on the Usage page. Everyone can see it — the
      // «building» strip at the top is already shown to everyone; the Stop button is where access is checked.
      // Non-admins only see build runs of reports they can view, and do not see who clicked.
      dsDung: (ctx.runsNow ? ctx.runsNow() : [])
        .filter((j: Dict) => admin || canView(user, String(j.id).replace(/-preview$/, '')))
        .map((j: Dict) => (admin || canEdit(user, String(j.id).replace(/-preview$/, '')) ? j : Object.assign({}, j, { by: '' }))),
      // With an external store, builds and configuration survive every deployment — no more
      // reason to stick a "temporary disk" warning on four tabs as before.
      luuBen: !books.EPHEMERAL || !!(ctx.storeOn && ctx.storeOn()),
      admins: admin ? ctx.ADMINS.slice() : undefined,      // only admins see the admin list
      adminThem: admin ? books.addedAdmins.slice() : undefined,    // people added through the UI
      duoiOk: DOMAIN_TEN,
      share: process.env.DIXI_SHARE !== '0',   // share links /s/ (sharelinks.js)
      tools: ctx.tools ? ctx.tools(user) : {},  // Data entry menu item (datasets.js), builder, catalog
      healthN: admin && ctx.healthCount ? ctx.healthCount() : 0,   // menu badge on System → Health
      ver: appVersion(),
      ext: admin ? { cards: extensions.settingsCards(), info: extensions.info() } : undefined,   // installed extensions: Settings cards, About card, banner
      update: admin ? updateInfo() : null,                           // a newer Dixi version is published (admins only)
      dataDir: admin ? books.DATA : undefined,
      vaiTen: ROLE_NAMES,
    },
    // Code lookup for EVERY report: the Groups page and the Opens page print codes by id and do not
    // have the report entries at hand. Sent to admins only — only they open those two pages anyway.
    maMap: admin ? Object.fromEntries(ctx.REPORTS.map((r: Dict) => [r.id, codeOf(r.id)])) : undefined,
    // Suggestions for the add-access box: people who have opened the cockpit before. Sent only to people
    // who manage some report — regular viewers do not need a list of colleagues.
    nguoiDaVao: reports.some((r: Dict) => r.canOwn) ? visitorList() : [],
    trash: (emptyTrash(), trashOf(user)),
    asks: requests.pending(user),                                    // access requests this person may answer
    asked: reports.length ? null : requests.stateFor(user, ''),      // sees nothing yet: did they already ask?
    // Unread access-change notices, only the ones that mention the current viewer.
    // Anyone who manages some report needs to see the group list to grant access.
    nhoms: reports.some((r: Dict) => r.canOwn) ? listGroups().map((g) => ({
      id: g.id, ten: g.ten, moTa: g.moTa || '', loai: g.loai, duoi: g.duoi || '',
      so: g.loai === 'quyTac' ? null : (g.emails || []).length,
      // Rule-based groups do not keep a member list, so count by who HAS EVER opened the cockpit.
      soVao: Object.keys(books.visits).filter((e) => inGroup(g, e)).length,
      // Emails granted but never signed in: either a typo, or that person has not come in yet.
      chuaVao: g.loai === 'quyTac' ? [] : (g.emails || []).filter((e: any) => !hasVisited(e)),
      emails: admin ? (g.emails || []) : undefined,
      dungO: [...(usedBy[g.id] || [])],
    })) : [],
    // Report sets. Regular users only see sets that still hold at least one report they can open;
    // admins also see empty sets, otherwise removing every report makes the set vanish
    // from the menu with no way left to fix it.
    bos: listSets(user)
      .filter((b) => admin || b.items.length)
      .map((b) => (admin ? b : Object.assign({}, b, { by: undefined, nhomAll: undefined, itemsAll: undefined, soTat: undefined }))),
    reports,
  };
}

export { snapshot };
