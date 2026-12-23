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
| Connectors | `connectors.js`, `connect-oauth.js`, `sources.js`, `dixi-connect.mjs`, `dixi-query.mjs` |
| Refresh, queue and schedule, data periods | `builds.js` (one refresh), `build-queue.js` (which starts when), `period.js`, `backfill.js` |
| Semantic layer | `models.js`, `metrics.js`, `query/` |
| Publishing, access, workspaces | `cockpit-core/` (the books and the rules: `access.js`, `periods.js`, `packages.js`, `schedule.js`…), `cockpit.js` (what the rest of the app sees of them), `cockpit-api/` (the addresses the admin app calls), `cockpit-ui/` (browser side) |
| Web server | `server.js` (settings, list of addresses), `server-routes/` (report page, workspace page, previews), `startup.js` |
| Row-level security | `rls.js`, `scopes.js`, `scope-levels.js` |
| MCP server | `mcp.js`, `oauth.js` |
| Share links | `sharelinks.js` |
| Channels, alerts | `email.js`, `telegram.js` (also the Channels page), `webhooks.js` (Slack, Teams), `alerts.js` |
| Builder | `builder/`, `dashboards.js`, `dash-report.js` |
| Sign-in layer | `dixi-auth.js`, `signin.js` (the proxy in front proves who the person is) |

## Want to change something? Open this file
All paths are under `src/app/`. Every file starts with a comment that says what it does.

### Screens
The admin app (the *cockpit*) is plain browser JavaScript in `cockpit-ui/`, one file per screen. The files are joined into one
script when Dixi starts, so they share functions without `import`; `cockpit-ui/index.js` explains the rules and the order.

| I want to change… | Browser side | Server side |
|---|---|---|
| Menu, top bar, locked pages of the public demo | `cockpit-ui/shell.js` | `cockpit-core/page.js` |
| Reports list, Getting started | `cockpit-ui/reports.js` | `cockpit-core/snapshot.js` |
| Side panel of a report (Overview, Sharing, Schedule, History) | `cockpit-ui/report-drawer.js`, `access-save.js` | `cockpit-api/periods.js`, `access.js` |
| Side panel, *Data* tab | `cockpit-ui/data-tab.js`, `sources.client.js` | `sources.js`, `reportmodel.js`, `datamodel.js` |
| Side panel, *Activity* tab | `cockpit-ui/activity.js` | `runtimes.js`, `runlog.js` |
| Refresh, Publish and *Build with AI* dialogs | `cockpit-ui/dialogs.js`, `ai.client.js` | `cockpit-api/periods.js`, `packages.js`, `period.js`, `ai-chat.js`, `claude-kit.js` |
| *Move from another tool* (old numbers against new ones) | `compare.client.js` | `compare.js` (storage, rights, holding Publish), `query/reconcile.js` (matching and judging) |
| *Add report*, uploads | `cockpit-ui/upload.js` | `cockpit-api/periods.js` (a finished file), `packages.js` (a package) |
| Workspaces | `cockpit-ui/workspaces.js` | `cockpit-api/workspaces.js`, the `/a/…` page in `server-routes/workspace.js` |
| Schedules | `cockpit-ui/schedules.js` | `cockpit-core/schedule.js`, `period.js` |
| People, Groups, access overview | `cockpit-ui/people.js`, `groups.js`, `access.js` | `cockpit-api/people.js`, `access.js` |
| Data scopes, row-level security | `scopes.client.js`, `rls.client.js` | `scopes.js`, `scope-levels.js`, `rls.js` |
| Usage | `cockpit-ui/usage.js` | `usage.js` |
| Settings, Trash, branding, backup | `cockpit-ui/settings.js` | `cockpit-api/reports.js`, `people.js`, `branding.js`, `backup.js` |
| Account settings, personal AI tokens | `cockpit-ui/account.js` | `cockpit-api/people.js`, `mcp.js` |
| What happens on a click | `cockpit-ui/events.js` | – |
| Colours, spacing, layout | `cockpit-ui/cockpit.css` | – |
| Connections, Channels, Share links, Health | – (each is its own page) | `connectors.js`, `telegram.js`, `sharelinks.js`, `health.js` |
| Data entry (uploads and forms) | `datasets-entry.client.js`, `datasets-formfill.client.js` | `datasets.js` |
| Explore, Models, Catalog | `explore*.client.js`, `models.client.js`, `catalog.client.js` | `explore.js`, `models.js`, `analyses.js` (saved analyses), `metrics.js`, `query/` |
| Company handbook (*Catalog → Handbook*) | `handbook.client.js` | `handbook.js` |
| Dashboard Builder | `builder/` | `dashboards.js`, `dash-report.js` |

### Features
| I want to… | Start here |
|---|---|
| Add a data source | `dixi-connect.mjs` reads it (one `query…()` function per source, listed near the end); `connectors.js` holds its settings form (`TYPES` and the field lists); a SQL source also needs its dialect in `query/sql.js` |
| Add a delivery channel | `telegram.js` or `email.js` as the example; [extensions.md](extensions.md) for one outside the core |
| Add or change an MCP tool | `mcp.js` |
| Change what a refresh reads (dates, windows) | `period.js` – pure functions, easy to test |
| Change sign-in | `dixi-auth.js`, `signin.js`, `src/deploy/Caddyfile.*` |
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
- Plain JavaScript on Node.js 22: no framework, no TypeScript, no build step. JSDoc types, file by file, are welcome.
- State is kept in JSON files in the data folder; `atomic.js` writes them safely, `filecache.js` reads the small ones again only
  when they changed.
- A module with its own addresses reads the request and answers with `http-util.js`.
- `test/architecture.test.js` keeps the shape: no dependency cycles, nothing requires `server.js`, no copied helpers, no file past
  1,500 lines. `cockpit-core/` is only for the cockpit; every other file asks `cockpit.js`.
- A new book (a JSON file of state) is one line in the list of `cockpit-core/books.js`: loading it and copying it to the store follow from there.
- Some names are short Vietnamese words: `quyen` access, `nhom` group, `bo` workspace, `ky` data period, `goi` package, `lich` schedule,
  `nguoi` person, `ve` draw, `ghi` write, `doc` read, `xoa` delete, `loi` error. New code uses English names.
- Tests are in `test/` and start a real Dixi on an empty folder: `npm ci`, then `npm test` in `src/app/`.
