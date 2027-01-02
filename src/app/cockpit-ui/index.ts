// The browser side of the cockpit page, one file per screen (the server side: cockpit-core/ for ledgers and rights, cockpit-api/ for routes).
//
// The files are ONE program. They are joined in the order below into a single function, so they share variables and
// functions without import/export: a function of base.ts is simply there in reports.ts. The build only takes the types out
// (build.mjs); cockpit-core/page.ts puts the result in the page. Build and restart Dixi to see a change.
//   • `var` and `function` at the top of a file are visible to every other file: keep names unique.
//   • Plain statements at the top of a file run when the page loads, in this order. events.ts is last because it starts it.
//   • A new screen: a new file here, its name in FILES, its menu entry in shell.ts, its frame in cockpit-core/page.ts.
//   • TypeScript without import/export: a type, `as` and `!` are fine, anything that would become code (enum, namespace) is not.

import fs = require('node:fs');
import path = require('node:path');

const FILES = [
  'base.js',
  'shell.js',
  'access-save.js',
  'access-panel.js',
  'groups.js',
  'usage.js',
  'activity.js',
  'account.js',
  'people.js',
  'navigation.js',
  'schedules.js',
  'reports.js',
  'apps.js',
  'workspaces.js',
  'access.js',
  'settings.js',
  'data-tab.js',
  'report-drawer.js',
  'upload.js',
  'bought.js',
  'dialogs.js',
  'draft-review.js',
  'events.js',
];
const read = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8');
/** The first line of each file says what it is; the browser does not need it. */
const body = (f: any) => read(f).replace(/^\/\*[^\n]*\*\/\r?\n/, '').replace(/\r?\n$/, '');

export = {
  FILES,
  CSS: read('cockpit.css'),
  CLIENT: '(function clientMain() {\n' + FILES.map(body).join('\n') + '\n})();',
};
