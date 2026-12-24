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

## Where it lives (`src/app/`)
| Component | Main files |
|---|---|
| Connectors | `connectors.ts`, `connect-oauth.ts`, `sources.ts`, `dixi-connect.mts`, `dixi-query.mts` |
| Refresh, queue and schedule, data periods | `builds.ts` (one refresh), `build-queue.ts` (which starts when), `period.ts`, `backfill.ts` |
| Semantic layer | `models.ts`, `metrics.ts`, `query/` |
| Publishing, access, workspaces | `cockpit-core/` (the books and the rules: `access.ts`, `periods.ts`, `packages.ts`, `schedule.ts`…), `cockpit.ts` (what the rest of the app sees of them), `cockpit-api/` (the addresses the admin app calls), `cockpit-ui/` (browser side) |
| Web server | `server.ts` (settings, list of addresses), `server-routes/` (report page, workspace page, previews), `startup.ts` |
| Row-level security | `rls.ts`, `scopes.ts`, `scope-levels.ts` |
| MCP server | `mcp.ts`, `oauth.ts` |
| Share links | `sharelinks.ts` |
| Channels, alerts | `email.ts`, `telegram.ts` (also the Channels page), `webhooks.ts` (Slack, Teams), `alerts.ts` |
| Builder | `builder/`, `dashboards.ts`, `dash-report.ts` |
| Sign-in layer | `dixi-auth.ts`, `signin.ts` (the proxy in front proves who the person is) |

## Want to change something? Open this file
All paths are under `src/app/`. Every file starts with a comment that says what it does.

### Screens
The admin app (the *cockpit*) is plain browser JavaScript in `cockpit-ui/`, one file per screen. The files are joined into one
script when Dixi starts, so they share functions without `import`; `cockpit-ui/index.ts` explains the rules and the order.

| I want to change… | Browser side | Server side |
|---|---|---|
| Menu, top bar, locked pages of the public demo | `cockpit-ui/shell.js` | `cockpit-core/page.ts` |
| Reports list, Getting started | `cockpit-ui/reports.js` | `cockpit-core/snapshot.ts` |
| Side panel of a report (Overview, Sharing, Schedule, History) | `cockpit-ui/report-drawer.js`, `access-save.js` | `cockpit-api/periods.ts`, `access.ts` |
| Side panel, *Data* tab | `cockpit-ui/data-tab.js`, `sources.client.js` | `sources.ts`, `reportmodel.ts`, `datamodel.ts` |
| Side panel, *Activity* tab | `cockpit-ui/activity.js` | `runtimes.ts`, `runlog.ts` |
| Refresh, Publish and *Build with AI* dialogs | `cockpit-ui/dialogs.js`, `ai.client.js` | `cockpit-api/periods.ts`, `packages.ts`, `period.ts`, `ai-chat.ts`, `claude-kit.ts` |
| *Move from another tool* (old numbers against new ones) | `compare.client.js` | `compare.ts` (storage, rights, holding Publish), `query/reconcile.ts` (matching and judging) |
| *Add report*, uploads | `cockpit-ui/upload.js` | `cockpit-api/periods.ts` (a finished file), `packages.ts` (a package) |
| Workspaces | `cockpit-ui/workspaces.js` | `cockpit-api/workspaces.ts`, the `/a/…` page in `server-routes/workspace.ts` |
| Schedules | `cockpit-ui/schedules.js` | `cockpit-core/schedule.ts`, `period.ts` |
| People, Groups, access overview | `cockpit-ui/people.js`, `groups.js`, `access.js` | `cockpit-api/people.ts`, `access.ts` |
| Data scopes, row-level security | `scopes.client.js`, `rls.client.js` | `scopes.ts`, `scope-levels.ts`, `rls.ts` |
| Usage | `cockpit-ui/usage.js` | `usage.ts` |
| Settings, Trash, branding, backup | `cockpit-ui/settings.js` | `cockpit-api/reports.ts`, `people.ts`, `branding.ts`, `backup.ts` |
| Account settings, personal AI tokens | `cockpit-ui/account.js` | `cockpit-api/people.ts`, `mcp.ts` |
| What happens on a click | `cockpit-ui/events.js` | – |
| Colours, spacing, layout | `cockpit-ui/cockpit.css` | – |
| Connections, Channels, Share links, Health | – (each is its own page) | `connectors.ts`, `telegram.ts`, `sharelinks.ts`, `health.ts` |
| Data entry (uploads and forms) | `datasets-entry.client.js`, `datasets-formfill.client.js` | `datasets.ts` |
| Explore, Models, Catalog | `explore*.client.js`, `models.client.js`, `catalog.client.js` | `explore.ts`, `models.ts`, `analyses.ts` (saved analyses), `metrics.ts`, `query/` |
| Company handbook (*Catalog → Handbook*) | `handbook.client.js` | `handbook.ts` |
| Dashboard Builder | `builder/` | `dashboards.ts`, `dash-report.ts` |

### Features
| I want to… | Start here |
|---|---|
| Add a data source | `dixi-connect.mts` reads it (one `query…()` function per source, listed near the end); `connectors.ts` holds its settings form (`TYPES` and the field lists); a SQL source also needs its dialect in `query/sql.ts` |
| Add a delivery channel | `telegram.ts` or `email.ts` as the example; [extensions.md](extensions.md) for one outside the core |
| Add or change an MCP tool | `mcp.ts` |
| Change what a refresh reads (dates, windows) | `period.ts` – pure functions, easy to test |
| Change sign-in | `dixi-auth.ts`, `signin.ts`, `src/deploy/Caddyfile.*` |
| Add a dashboard template | `builder/templates/*.json` |
| Fix or add a translation | `i18n/<language>.json`; the key is the English text on screen |

### How far it goes
Dixi is **one process on one server**, with its state in memory and in files. That keeps an install to one container and no
database, and it sets the limits:

- Two copies of Dixi on the same data folder are not supported: each would overwrite the books of the other.
- More people need a faster CPU rather than more servers. Finished reports are files, so opening one is cheap; the reports list of
  the admin app is the heaviest page, because it looks at every report the person can open.
- Refreshes run in child processes under a memory budget (`BUILD_BUDGET_MB`, `BUILD_MAX`), so a heavy one waits instead of taking
  the server down.

### Reading the code
- TypeScript on Node.js 22, no framework. `npm run build` checks the types and writes JavaScript to `src/build/`: that is what runs. Browser
  code stays plain JavaScript. Imports name the `.js` file they become: `./rls.js` is `rls.ts`.
- `types/` holds the shared types. In `types/access.ts` a scope of `null` means every row and an empty list means no row, and the compiler keeps
  the two apart.
- State is kept in JSON files in the data folder; `atomic.ts` writes them safely, `filecache.ts` reads the small ones again only
  when they changed.
- A module with its own addresses reads the request and answers with `http-util.ts`.
- `test/architecture.test.js` keeps the shape: no dependency cycles, nothing requires `server.ts`, no copied helpers, no file past
  1,500 lines. `cockpit-core/` is only for the cockpit; every other file asks `cockpit.ts`.
- A new book (a JSON file of state) is one line in the list of `cockpit-core/books.ts`: loading it and copying it to the store follow from there.
- Some names are short Vietnamese words: `quyen` access, `nhom` group, `bo` workspace, `ky` data period, `goi` package, `lich` schedule,
  `nguoi` person, `ve` draw, `ghi` write, `doc` read, `xoa` delete, `loi` error. New code uses English names.
- Tests are in `test/` and start a real Dixi on an empty folder: `npm ci`, then `npm test` in `src/app/`.
