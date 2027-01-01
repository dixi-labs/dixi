# Design decisions

The choices that shape Dixi, why they were made and what they cost. Read this before a change that works against one of them. To change a
decision, open an issue first.

## One process, files instead of a database

Dixi is one Node.js process. Its state is JSON files in one data folder, written through `lib/ledger.ts`.

- **Why:** an installation is one container, a backup is one folder, and nobody has to run a database, a cache and a queue.
- **Cost:** two copies cannot share a data folder, and growth means a faster server, not more servers.

## A report is text

A report is a package of files: `spec.json`, SQL and a page. There is no binary format, and a report made by dragging becomes the same package as one
written by an AI. [What is inside](report-structure.md).

- **Why:** people and AI can read it, compare two versions, keep it in git and fix one line.
- **Cost:** everything that can change a number must be in those files or in the catalog, so a new feature starts with its place in the format.

## Several ways in, one result

AI, Explore, SQL, git and notebooks all lead to a draft with the same checks. A feature that works for only one of them is not finished.

- **Why:** AI makes the first version fast, and analysts need to take over at any point. See the [vision](vision.md).

## A report is run once and read many times

A refresh runs the queries, builds the page and keeps it as a data period. Opening a report reads a file. It does not query the source.

- **Why:** a hundred readers cost the source as much as one, and an old period shows the numbers that people saw that day.
- **Cost:** the numbers are as fresh as the last refresh. Explore, dashboards and live reports ask the source when that is not enough.

## Reports and apps are one list

An item is a report, which people read, or an app, which people use. Both have the same links, codes, access, versions, approvals and sandbox. The
type is one word on the item (`cockpit-core/items.ts`), next to its topic, a free label.

- **Why:** a second store for apps would mean a second set of access rules to keep right.
- **Derived, not stored:** where the numbers come from (live, scheduled, manual, none) follows from the package, the schedule and the source. A stored
  copy would be wrong after the next change of any of them.
- **Cost:** Dixi cannot look into an uploaded page. An uploaded app counts as one without data, and only an admin can say that it is an app.
- **An app may have no queries, a report may not** (`reports/appspec.ts`). A report without a source would be numbers that nobody can check. For an app the
  person who publishes is told that it declares none.
- **An app, a draft, and a report sent by an AI or a token may not contact other addresses** (`lib/appnet.ts`). Such a page holds data or takes input,
  and could send it anywhere, in a draft as soon as the reviewer opens it. The header of the page tells the browser to refuse it; an admin allows
  single addresses per item. A published package that a person uploaded in Dixi, and everything published before this rule, is only reported: many of
  them load a font or a chart library from the web. The mark is `closed`, on the version (`versions.json`) and on each period built from it, so a kept
  period does not change when another version is published. Such a page always stands in a frame
  of Dixi (`lib/closedframe.ts`): opened alone, it could load an address in advance or move itself to another one, and a browser refuses both only in a frame.
  **Limit:** a link that somebody clicks still opens another page, and the person sees it open. WebRTC and `preconnect` get past the header too, and no browser setting of the page stops them (measured in Chrome and Edge).
  A package from an AI or a token is refused when its page has one of them. That check reads the text of the page; the person who publishes still reviews the draft.

## AI proposes, a person publishes

Whatever arrives from an AI, from git or from an editor becomes a draft. No tool of the MCP server can publish, change access or delete.

- **Why:** a wrong number in front of the whole company costs more than one click.

## Rows are removed on the server

The page sent to a reader holds only the rows that reader may see. Nothing is hidden in the browser.

- **Why:** anyone can read the source of an HTML page.
- **In the code:** a scope of `null` means every row, an empty list means no row. The compiler keeps the two apart (`types/access.ts`), because
  confusing them would show everything to a person who may see nothing.

## A report cannot reach the app around it

Reports are HTML that an AI may have written, so they open in a sandbox with an origin of their own. A script inside a report cannot call Dixi as
the person who reads it.

## Reports that run code are for admins

A package from an AI, from git or from an editor may hold SQL that only reads, and a page. A package with `.mjs` files runs on the server, so only an
admin may upload one.

## No framework, few dependencies

The server uses the HTTP module of Node.js. The browser side is plain scripts, written in TypeScript, without a bundler. Charts are drawn by Dixi as SVG.

- **Why:** fewer packages to update and to trust, and a report with charts stays small enough to e-mail.
- **Cost:** each chart type is written by hand, so there are fewer of them than in tools built on a chart library.
- **One set:** the Chart gallery, the Dashboard Builder and reports made with AI use the same charts (`page-kit/`), so what a person chooses is what
  the report shows. Explore, and charts that come from it, still use `viz/`. See [Where it is going](architecture.md#where-it-is-going).

## TypeScript on the server, checked before it runs

`npm run build` checks the types and writes the JavaScript that runs. A type error stops the build.

## English in the code, translations on top

The text on screen is English in the source. Other languages are dictionaries in `i18n/` whose keys are the English sentences, so a missing
translation shows English instead of breaking the page.
