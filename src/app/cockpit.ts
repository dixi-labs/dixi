// cockpit.ts — the front door of the Dixi cockpit: starts it, answers its page and its /_… addresses, and is what the rest of the
// app requires. No query / report-build logic here: that is in builds.js.
//
// Where things are:
//   cockpit-core/  the ledgers and the rules, one file per subject. Each requires only the ones it needs, never this file:
//                    books.js       the ledgers themselves: read, write, load from the store (every other file uses it)
//                    access.js      who may do what        periods.js   the data of a report    packages.js  its code versions
//                    schedule.js    when it refreshes      library.js   which reports exist     labels.js    display codes
//                    items.js       report or app, topic, where its numbers come from
//                    workspaces.js  report sets            records.js   opens, runs, starts     limits.js    version, update, limits
//                    snapshot.js    the answer to /_cockpit             page.js      the HTML of the page
//   cockpit-api/   the addresses the page calls, one file per screen
//   cockpit-ui/    the browser code, one file per screen
//
// The rest of the app (server.js, builds.js, the pages with their own file) goes through the exports at the end of this file.

import type { Dict, Req, Res, User } from './types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import { jsonTo, mail } from './lib/http-util.js';
import { ctx, connect, books, BOOKS, loadBooks, applyBooks, markReady } from './cockpit-core/books.js';
import access = require('./cockpit-core/access.js');
import approvals = require('./cockpit-core/approvals.js');
import items = require('./cockpit-core/items.js');
import labels = require('./cockpit-core/labels.js');
import library = require('./cockpit-core/library.js');
import packages = require('./cockpit-core/packages.js');
import periods = require('./cockpit-core/periods.js');
import records = require('./cockpit-core/records.js');
import schedule = require('./cockpit-core/schedule.js');
import workspaces = require('./cockpit-core/workspaces.js');
import requests = require('./cockpit-core/requests.js');
import { snapshot } from './cockpit-core/snapshot.js';
import { page } from './cockpit-core/page.js';

let routes: any = null;                          // cockpit-api/: made in init(), when ctx is known

function init(c: any) {
  connect(c);
  loadBooks();
  for (const r of ctx.REPORTS) {
    if (!books.acl[r.id]) books.acl[r.id] = { public: true, viewers: [] as any[] };            // keep the old convention: anyone signed in can view
    if (!books.versions[r.id]) books.versions[r.id] = { active: 'src', items: [] as any[] };
    if (!books.sched[r.id]) books.sched[r.id] = { enabled: true, freq: 'daily', time: ctx.REBUILD_AT, dows: [1], doms: [1], dow: 1 };
    fs.mkdirSync(periods.periodsDir(r.id), { recursive: true });
  }
  // Half-finished upload chunks from last time (user closed the tab midway) must not linger and take up space.
  try {
    const dir = packages.uploadsDir();
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) {
      const fp = path.join(dir, f);
      if (Date.now() - fs.statSync(fp).mtimeMs > 2 * 3600000) fs.rmSync(fp, { force: true });
    }
  } catch (e) { /* if cleanup fails, never mind */ }
  routes = (require('./cockpit-api/index.js') as typeof import('./cockpit-api/index.js'))();
  console.log(`[cockpit] ledgers: ${books.DATA}${books.EPHEMERAL ? ' (TEMP DISK — lost when the pod restarts)' : ''}, keeping ${periods.MAX_PERIODS} periods/report`);
}

/** Answers the /_… addresses of the cockpit page. Returns true if the request has been handled. */
function api(req: Req, res: Res, url: URL, user: User) {
  return routes({ req, res, url, user, admin: ctx.isAdmin(user), json: jsonTo(res), p: url.pathname });
}

const { canView, canEdit, seesReason, runTextFor, canOwn, roleText, visibleReports, setAcl, grantsOf, visitorList, addedAdminsList } = access;
const { externalList, setExternal, reportsBookList, setReportsBook, inTrash } = library;
const { pkgDirFor, restorePkg, receivePackage, registerVersion, activePkgDir, lostVersion, packageOf, packageForBuild, activateVersion, versionList, restoreActivePkgs } = packages;
const { logOpen, openLog, logBuild, buildLog, saveModel, modelOf, modelPeriods, logBoot, bootLog } = records;
const { scheduleOf, setSchedule, slotsOn, nextRun } = schedule;
const {
  lockOf, isSnap, resolveKey, oldBuilds, listPeriods, activePeriod, newestPeriod, activePath, resolvePath, savePeriod, hasPeriod, periodPath, periodInfo,
  specOf, freshOf, refreshPlan,
} = periods;

export = {
  init, api, page, snapshot,
  emailOk: (e: any) => access.DOMAIN_OK_RE.test(mail(e)),
  askedAccess: requests.stateFor,                  // the «No access» page: did this person already ask?
  canView, canOpen: access.canOpen, canEdit, seesReason, runTextFor, canOwn, roleText, visibleReports, setAcl, BOOKS, applyBooks, inTrash, markReady, externalList, setExternal,
  reportsBookList, setReportsBook, pkgDirFor, restorePkg, receivePackage, samePackage: packages.sameAs, codeInUse: labels.codeInUse,
  mayDraft: access.mayDraft, editsAny: access.editsAny, draftRefused: packages.draftRefused, tellDraft: packages.tellDraft,
  /** Withdraw a draft: an admin, whoever sent it, and the owner of a new report that was never published. */
  mayDiscard: (user: User, id: string) => !!user && !!user.email && canEdit(user, id) && (ctx.isAdmin(user) || [approvals.senderOf(id), access.draftOwner(id)].includes(mail(user.email))),
  listSets: workspaces.listSets, getSet: workspaces.getSet, codeOf: labels.codeOf, dataOf: items.dataOf,
  netPolicy: items.netPolicy, hostsOf: items.hostsOf, outsideOf: items.outsideOf, outsideIn: items.outsideIn, closedVersion: packages.closedVersion,
  // User groups for other modules (datasets.js: who may upload / fill a form).
  listGroups: () => access.listGroups().map((g) => ({ id: g.id, ten: g.ten })),
  inGroupId: (gid: string | number, e: any) => access.inGroup(books.groupBook[gid], e),
  // Members of a group with a member list (e-mail recipients); a group defined by an e-mail domain has none to list.
  groupEmails: (gid: string | number) => (books.groupBook[gid] && books.groupBook[gid].loai !== 'quyTac' ? (books.groupBook[gid].emails || []).slice() : []),
  grantsOf,                                         // access list of a report (rls.js: whom the shared table reaches)
  lastVisit: (e: string) => Number((books.visits[mail(e)] || {} as Dict).lan) || 0,
  actAs: access.actAs,                           // records that this person was here today
  visitorList,                                   // people who have signed in — rls.js pre-warms their views
  pendingList: () => Object.keys(books.pendingPkg).map((id) => Object.assign({ id }, books.pendingPkg[id])),
  dropPending: (id: string) => { packages.markNever(id, (books.pendingPkg[id] || {} as Dict).v); library.setPending(id, null); },
  titleOf: (id: string) => books.titles[id] || '',
  heapSetOf: (id: string) => Number(books.heaps[id]) || 0,
  addedAdminsList,
  logOpen, openLog, logBuild, buildLog, saveModel, modelOf, modelPeriods, logBoot, bootLog,
  lockOf, scheduleOf, setSchedule, slotsOn, nextRun, resolveKey, oldBuilds,
  isSnap, listPeriods, activePeriod, newestPeriod, activePath, resolvePath, savePeriod, hasPeriod, periodPath, periodInfo, specOf, freshOf, refreshPlan,
  approvals, registerVersion, activePkgDir, lostVersion, packageOf, packageForBuild, activateVersion, versionList, restoreActivePkgs,
  get MAX_PERIODS() { return periods.MAX_PERIODS; },
  get EPHEMERAL() { return books.EPHEMERAL; },
};
