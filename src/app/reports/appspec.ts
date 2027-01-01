// appspec.ts — what a package says about the item itself, in spec.json: "type", "icon" and "color". And the one kind of package that asks
// no source anything: an app with "queries": [].
//
//   { "title": "Loan calculator", "type": "app", "icon": "calculator", "color": "teal", "queries": [], "builder": "builder/app.html" }
//
// Pure: used by the check of a package (server.ts), the cockpit (items.ts), the guide for an AI (mcp.ts) and the briefs (ai-chat.ts).

import type { Dict } from '../types/core.js';
import { ICONS, COLORS } from '../lib/appicons.js';

/** The package has no query. Only an app may be like that, and only when it says so with an empty list. */
const noQueries = (spec: any): boolean => !!spec && Array.isArray(spec.queries) && !spec.queries.length;
/** What needs rows of a query. In an app without any, each of these would do nothing, so whoever wrote it meant something else. */
const NEED_DATA = ['page', 'model', 'rls', 'log', 'period', 'suggest'];

/** → the first thing that is wrong, or null */
function check(spec: Dict, files: Dict[]): string | null {
  if (spec.type !== undefined && spec.type !== 'report' && spec.type !== 'app') return 'spec.json: "type" is "report" or "app".';
  const app = spec.type === 'app';
  for (const [key, known] of [['icon', ICONS], ['color', COLORS]] as [string, Dict][]) {
    if (spec[key] === undefined) continue;
    if (!app) return `spec.json: "${key}" is only for an app ("type": "app").`;
    if (typeof spec[key] !== 'string' || !Object.hasOwn(known, spec[key])) return `spec.json: "${key}" is one of ${Object.keys(known).join(', ')}.`;
  }
  if (!Array.isArray(spec.queries) || spec.queries.length > 10 || (!spec.queries.length && !app)) return 'spec.json must declare 1–10 queries. Only an app may have none: "type": "app", "queries": [].';
  if (spec.queries.length) return null;
  const odd = NEED_DATA.find((k) => spec[k] !== undefined);
  if (odd) return `spec.json: "${odd}" needs data, and this app has no queries. Remove it, or add a query.`;
  if (files.some((f) => String(f.path).startsWith('queries/'))) return 'The package has files in queries/, but spec.json lists no query.';
  const pages = files.map((f) => String(f.path)).filter((p) => /^builder\/[^/]+\.html$/.test(p));
  if (pages.length !== 1) return 'An app without queries needs its page: exactly one builder/*.html file.';
  if (spec.builder !== pages[0]) return `spec.json: name the page of the app: "builder": "${pages[0]}".`;      // without it Dixi would show its own page
  return null;
}

/** For an AI, in the guide and in the brief. */
const GUIDE = `An app is something people USE: a calculator, a checklist, a small game. A report is something they READ. Same package, same draft, same
review; it stands among the apps of the Library, as a card with an icon.
  { "title": "Loan calculator", "type": "app", "icon": "calculator", "color": "teal", "queries": [], "builder": "builder/app.html" }
- "type": "app". Leave it out for a report. Ask when it is not clear which of the two the person wants.
- "icon" (optional, without it the card shows the first letter of the name): ${Object.keys(ICONS).join(' ')}
- "color" (optional): ${Object.keys(COLORS).join(' ')}
- "queries": [] when it needs no data. Then the package is spec.json and the one page it names in "builder", without "page", "model", "period", "rls" or "log",
  and the page needs no ingestInlineGz. An app that shows data has queries like a report, and everything said about them holds.
The page of an app: one self-contained HTML file with </head> and </body>, no script, style, font or image from another address. It runs in a sandbox:
no cookies, localStorage throws, nothing is kept after a reload, no request to Dixi; do not promise that anything is saved. Dixi blocks every request
to another address (a CDN, an API, a font, a picture); only an admin can allow one, so put everything into the file. WebRTC and <link rel="preconnect"> are refused. A link may open another page. It works on a phone (390 px,
no sideways scrolling, nothing under 12 px, buttons at least 40 px high) and with the keyboard; every input has a label; light and dark. Say what is wrong
next to an input instead of showing NaN. Real figures typed into the page never refresh: make a rate or a price an input the person can change, or
use a query.`;

export = { check, noQueries, GUIDE };
