# Design decisions

The choices that shape Dixi, why they were made and what they cost. Read this before a change that works against one of them. To change a
decision, open an issue first.

## One process, files instead of a database

Dixi is one Node.js process. Its state is JSON files in one data folder, written through `lib/atomic.ts`.

- **Why:** an installation is one container, a backup is one folder, and nobody has to run a database, a cache and a queue.
- **Cost:** two copies cannot share a data folder, and growth means a faster server, not more servers.

## A report is run once and read many times

A refresh runs the queries, builds the page and keeps it as a data period. Opening a report reads a file. It does not query the source.

- **Why:** a hundred readers cost the source as much as one, and an old period shows the numbers that people saw that day.
- **Cost:** the numbers are as fresh as the last refresh. Explore, dashboards and live reports ask the source when that is not enough.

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
- **The exception:** a report that needs an unusual chart can take one from the Chart library. Dixi then puts Apache ECharts into that report, about
  1.1 MB, and into no other.

## TypeScript on the server, checked before it runs

`npm run build` checks the types and writes the JavaScript that runs. A type error stops the build.

## English in the code, translations on top

The text on screen is English in the source. Other languages are dictionaries in `i18n/` whose keys are the English sentences, so a missing
translation shows English instead of breaking the page.
