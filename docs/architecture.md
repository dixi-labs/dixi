# Architecture

```
┌────────────┐  read-only  ┌───────────────┐       ┌──────────────┐
│ Data       │────────────►│ Connectors    │──────►│ Semantic     │
│ sources    │             │ + scheduler   │       │ layer        │
└────────────┘             └───────────────┘       └──────┬───────┘
                                                          │
                     ┌────────────── MCP ◄── AI agents ───┤
                     ▼                                    ▼
              ┌──────────────┐  review  ┌─────────────────────────┐
              │ Report drafts│─────────►│ Published reports        │
              └──────────────┘          │ link · periods · refresh │
                                        └──────────┬──────────────┘
                                                   │ row-level security
                                                   ▼
                                     Readers (web, mobile, email, Telegram)
```

## Components
- **Connectors** – read data with read-only credentials; one module per source.
- **Scheduler** – runs queries on a schedule or on demand; live reports share one cached fetch.
- **Semantic layer** – metrics, dimensions, relationships used by every report and by the AI.
- **Publishing** – versioned report packages (HTML + data + spec), permanent links, data periods.
- **Access** – users, groups, workspaces, row-level rules applied before data reaches the browser.
- **MCP server** – tools for agents to read models and create drafts; never publishes on its own.
- **Channels** – email, Telegram, Slack, Microsoft Teams; alerts when a number crosses a limit.

## The folders (`src/app/`)
Each area of Dixi has a folder with its server code (`.ts`) and its browser code (`.client.ts`) side by side.

| Folder | What is in it |
|---|---|
| `server.ts`, `cockpit.ts`, `dixi-auth.ts`, `extensions.ts`, `preload.mts` | The entry points. Nothing else stays at the root |
| `reports/` | A report from its package to the finished page: refresh, dates, page, checks, drafts, comparison, export |
| `move/` | Reads the project of an old Power BI report (`.pbip`) and says what of it moves to Dixi |
| `datasources/` | Connections, the reader of every source, uploads and forms, the SQL editor |
| `catalog/` | Certified metrics, reference figures, the handbook, import from dbt |
| `explore/` | Models, Explore, saved analyses, maps |
| `builder/` | Dashboard Builder |
| `access/` | Row-level security, data scopes, sign-in page, OAuth |
| `ai/` | MCP server, *Build with AI*, the assistant beside a report |
| `delivery/` | E-mail, Telegram, Slack, Teams, alerts, share links |
| `system/` | Health, backup, usage, help, branding, translation, start and stop |
| `demo/` | The public live demo |
| `chart-library/` | The Chart gallery page, and what each chart is for (`library.ts`), read by the page, the Dashboard Builder and the MCP server |
| `cockpit-core/`, `cockpit-api/`, `cockpit-ui/` | The admin app: its books and rules, its addresses, its screens |
| `server-routes/` | The report page, the workspace page, previews |
| `query/`, `viz/`, `page-kit/` | Calculations and charts, shared by the server, the screens and the reports |
| `lib/` | Small helpers that need nothing else of Dixi |
| `types/`, `test/`, `i18n/` | Shared types, tests, translations |

## The parts and their main files
| Component | Main files |
|---|---|
| Connectors | `datasources/connectors.ts`, `datasources/connect-oauth.ts`, `reports/sources.ts`, `datasources/dixi-connect.mts`, `datasources/dixi-query.mts` |
| Refresh, queue and schedule, data periods | `reports/builds.ts` (one refresh), `reports/build-queue.ts` (which starts when), `reports/period.ts`, `reports/backfill.ts` |
| Semantic layer | `explore/models.ts`, `catalog/metrics.ts`, `query/` |
| Publishing, access, workspaces | `cockpit-core/` (the books and the rules: `items.ts`, `access.ts`, `periods.ts`, `packages.ts`, `schedule.ts`…), `cockpit.ts` (what the rest of the app sees of them), `cockpit-api/` (the addresses the admin app calls), `cockpit-ui/` (browser side) |
| Web server | `server.ts` (settings, list of addresses), `server-routes/` (report page, workspace page, previews), `system/startup.ts` |
| Row-level security | `access/rls.ts`, `access/scopes.ts`, `access/scope-levels.ts` |
| MCP server | `ai/mcp.ts`, `access/oauth.ts` |
| Share links | `delivery/sharelinks.ts` |
| Channels, alerts | `delivery/email.ts`, `delivery/telegram.ts` (also the Channels page), `delivery/webhooks.ts` (Slack, Teams), `delivery/alerts.ts` |
| Builder | `builder/`, `builder/dashboards.ts`, `builder/dash-report.ts` |
| Sign-in layer | `dixi-auth.ts`, `access/signin.ts` (the proxy in front proves who the person is) |

## Want to change something? Open this file
All paths are under `src/app/`. Every file starts with a comment that says what it does.

### Screens
The admin app (the *cockpit*) is browser code in `cockpit-ui/`, one TypeScript file per screen and no framework. The files are joined into one
script when Dixi starts, so they share functions without `import`; `cockpit-ui/index.ts` explains the rules and the order.

| I want to change… | Browser side | Server side |
|---|---|---|
| Menu, top bar, locked pages of the public demo | `cockpit-ui/shell.ts` | `cockpit-core/page.ts` |
| Library: tabs, rows, app cards, Getting started | `cockpit-ui/reports.ts`, `cockpit-ui/apps.ts` | `cockpit-core/snapshot.ts` |
| Side panel of a report (Overview, Sharing, Schedule, History) | `cockpit-ui/report-drawer.ts`, `access-save.ts` | `cockpit-api/periods.ts`, `access.ts` |
| Side panel, *Data* tab | `cockpit-ui/data-tab.ts`, `reports/sources.client.ts` | `reports/sources.ts`, `reports/reportmodel.ts`, `reports/datamodel.ts` |
| Side panel, *Activity* tab | `cockpit-ui/activity.ts` | `reports/runtimes.ts`, `reports/runlog.ts` |
| Refresh, Publish and *Build with AI* dialogs | `cockpit-ui/dialogs.ts`, `ai/ai.client.ts` | `cockpit-api/periods.ts`, `packages.ts`, `reports/period.ts`, `ai/ai-chat.ts`, `ai/claude-kit.ts` |
| *Move from another tool* (old numbers against new ones) | `reports/compare.client.ts` | `reports/compare.ts` (storage, rights, holding Publish), `query/reconcile.ts` (matching and judging) |
| What of a Power BI report moves over | `move/project.client.ts` (picks the files, draws the answer) | `move/pbip.ts` (the folder), `tmdl.ts` `pages.ts` `dax.ts` `mquery.ts` (one reader per format), `fit.ts` (**the rules: a new chart, function or source goes here or in the lists of the readers**), `project.ts` (what the screen and an AI are told) |
| *Add report*, uploads | `cockpit-ui/upload.ts` | `cockpit-api/periods.ts` (a finished file), `packages.ts` (a package) |
| Workspaces | `cockpit-ui/workspaces.ts` | `cockpit-api/workspaces.ts`, the `/a/…` page in `server-routes/workspace.ts` |
| Schedules | `cockpit-ui/schedules.ts` | `cockpit-core/schedule.ts`, `reports/period.ts` |
| Access: People & groups, Reports, share links, History | `cockpit-ui/people.ts`, `groups.ts`, `access.ts`, `access-panel.ts` (the panel on the right) | `cockpit-api/people.ts`, `access.ts`, `cockpit-core/access-log.ts`, `delivery/sharelinks.ts` |
| Row rules, for one report and for all | `access/scopes.client.ts`, `access/rls.client.ts` | `access/scopes.ts`, `access/scope-levels.ts`, `access/rls.ts` |
| Usage | `cockpit-ui/usage.ts` | `system/usage.ts` |
| Settings, Trash, branding, backup | `cockpit-ui/settings.ts` | `cockpit-api/reports.ts`, `people.ts`, `system/branding.ts`, `system/backup.ts` |
| Account settings, personal AI tokens | `cockpit-ui/account.ts` | `cockpit-api/people.ts`, `ai/mcp.ts` |
| What happens on a click | `cockpit-ui/events.ts` | – |
| Colours, spacing, layout | `cockpit-ui/cockpit.css` | – |
| Connections, Channels, Health | – (each is its own page) | `datasources/connectors.ts`, `delivery/telegram.ts`, `system/health.ts` |
| Data entry (uploads and forms) | `datasources/datasets-entry.client.ts`, `datasources/datasets-formfill.client.ts` | `datasources/datasets.ts` |
| Explore, Models, Catalog | `explore/explore*.client.ts`, `explore/models.client.ts`, `catalog/catalog.client.ts` | `explore/explore.ts`, `explore/models.ts`, `explore/analyses.ts` (saved analyses), `catalog/metrics.ts`, `query/` |
| Company handbook (*Catalog → Handbook*) | `catalog/handbook.client.ts` | `catalog/handbook.ts` |
| Chart gallery | `chart-library/chartlibrary.client.ts` | `chart-library/chartlibrary.ts`, `chart-library/library.ts`; the drawings are in `page-kit/` |
| Dashboard Builder | `builder/` | `builder/dashboards.ts`, `builder/dash-report.ts` |

### Features
| I want to… | Start here |
|---|---|
| Add a data source | `datasources/dixi-connect.mts` reads it (one `query…()` function per source, listed near the end); `datasources/connectors.ts` holds its settings form (`TYPES` and the field lists); a SQL source also needs its dialect in `query/sql.ts` |
| Add a delivery channel | `delivery/telegram.ts` or `delivery/email.ts` as the example; [extensions.md](extensions.md) for one outside the core |
| Add or change an MCP tool | `ai/mcp.ts` |
| Change what a refresh reads (dates, windows) | `reports/period.ts` – pure functions, easy to test |
| Change sign-in | `dixi-auth.ts`, `access/signin.ts`, `src/deploy/Caddyfile.*` |
| Add a dashboard template | `builder/templates/*.json` |
| Fix or add a translation | `i18n/<language>.json`; the key is the English text on screen |

### How far it goes
Dixi is **one process on one server**, with its state in memory and in files. That keeps an install to one container and no
database, and it sets the limits:

- Two copies of Dixi on the same data folder are not supported: each would overwrite the books of the other.
- More people need a faster CPU rather than more servers. Finished reports are files, so opening one is cheap; the reports list of
  the admin app is the heaviest page, because it looks at every report the person can open.
- Every child process (queries, filtered pages, comparisons, refreshes) asks `lib/children.ts` for its room first: one limit, taken from the memory of the
  container (`DIXI_WORK_MEM_MB` overrides it). A new `spawn` goes through `children.run`; for a query, `connectors.workMb(id)` says how much. People go before background work, and the person with the fewest running first.
- Refreshes run in child processes under a memory budget (`BUILD_BUDGET_MB`, `BUILD_MAX`), so a heavy one waits instead of taking
  the server down.

### Where it is going
Dixi stays one small core. What should be easy for others to add gets a **contract**: a written interface with a version, a check, and one place to add a
file. Today none of the four is finished. This is the most useful work on the architecture, and the order below is the order we want to do it in.

| Contract | Today | Goal |
|---|---|---|
| **Report format** | `spec.json` is documented with an example and checked in several modules (`access/rls.ts`, `reports/reportmodel.ts`, `reports/reportpage.ts`, `reports/period.ts`). It has no version | A version number, one JSON Schema that the server, the skills and CI share, and a rule for old versions |
| **Chart** | Reports draw with `page-kit/`, Explore with `viz/`. A new chart type touches about six files | One description of a chart (metrics, by, split, options) that both can draw, and one file per type |
| **Connector** | A SQL source touches its reader, its settings form, `query/sql.ts` and the readers of SQL text: nine files name Snowflake. What must hold for a new one is a test: `dialects.test.js` asks it the same 107 questions as every other source | One file per source: fields of the form, how to test it, how to read it, its dialect |
| **Channel** | Each channel has its own module and is named in the alerts and the Channels page | One file per channel: fields, test, send |

What will not change: one process, state in files, rights checked on the server, and drafts that a person publishes ([decisions](decisions.md)).

### Reading the code
- TypeScript on Node.js 22, no framework. `npm run build` checks the types and writes JavaScript to `src/build/`: that is what runs. The browser
  code of the screens (`*.client.ts`, `cockpit-ui/`, `builder/`, `page-kit/`) is TypeScript without import/export: the build only takes the types out. `query/` and `viz/` also run in the page. Imports name the `.js` file they become: `./rls.js` is `rls.ts`.
- `types/` holds the shared types. In `types/access.ts` a scope of `null` means every row and an empty list means no row, and the compiler keeps
  the two apart.
- State is kept in JSON files in the data folder. Read and save them with `lib/ledger.ts`: it keeps a second copy (`.bak`), puts a damaged file
  aside instead of replacing it, tells **Health**, and throws when a save fails, so an answer never says «saved» when it is not. Pass `undo` to
  put the memory back. `lib/atomic.ts` writes any other file safely, `lib/filecache.ts` reads the small ones again only
  when they changed.
- A module with its own addresses reads the request and answers with `lib/http-util.ts`.
- `test/architecture.test.js` keeps the shape: only the entry points at the root, `lib/` needs nothing but itself, no dependency cycles, nothing requires `server.ts`, no copied helpers, no file past
  1,500 lines. `cockpit-core/` is only for the cockpit; every other file asks `cockpit.ts`.
- A new book (a JSON file of state) is one line in the list of `cockpit-core/books.ts`: loading it and copying it to the store follow from there.
- What an item is (report or app), its topic, and whether it has data at all come from `cockpit-core/items.ts`. Ask `dataOf()`; do not work it
  out again from the schedule or the source.
- Some names are short Vietnamese words: `quyen` access, `nhom` group, `bo` workspace, `ky` data period, `goi` package, `lich` schedule,
  `nguoi` person, `ve` draw, `ghi` write, `doc` read, `xoa` delete, `loi` error. New code uses English names.
- Tests are in `test/` and start a real Dixi on an empty folder: `npm ci`, then `npm test` in `src/app/`.
