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
- **Channels** – email, Telegram; more via plugins.

## Where it lives (`src/app/`)
| Component | Main files |
|---|---|
| Connectors | `connectors.js`, `connect-oauth.js`, `sources.js`, `dixi-connect.mjs`, `dixi-query.mjs` |
| Scheduler and data periods | `server.js`, `period.js`, `backfill.js` |
| Semantic layer | `models.js`, `metrics.js`, `query/` |
| Publishing, access, workspaces | `server.js`, `cockpit.js` (server side), `cockpit-ui/` (browser side) |
| Row-level security | `rls.js`, `scopes.js`, `scope-levels.js` |
| MCP server | `mcp.js`, `oauth.js` |
| Share links | `sharelinks.js` |
| Channels | `email.js`, `telegram.js` |
| Builder | `builder/`, `dashboards.js`, `dash-report.js` |
| Sign-in layer | `dixi-auth.js`, `signin.js` (the proxy in front proves who the person is) |

## Want to change something? Open this file
All paths are under `src/app/`. Every file starts with a comment that says what it does.

### Screens
The admin app (the *cockpit*) is plain browser JavaScript in `cockpit-ui/`, one file per screen. The files are joined into one
script when Dixi starts, so they share functions without `import`; `cockpit-ui/index.js` explains the rules and the order.

| I want to change… | Browser side | Server side |
|---|---|---|
| Menu, top bar, locked pages of the public demo | `cockpit-ui/shell.js` | `page()` in `cockpit.js` |
| Reports list, Getting started | `cockpit-ui/reports.js` | `snapshot()` in `cockpit.js` |
| Side panel of a report (Overview, Sharing, Schedule, History) | `cockpit-ui/report-drawer.js`, `access-save.js` | `cockpit.js` |
| Side panel, *Data* tab | `cockpit-ui/data-tab.js`, `sources.client.js` | `sources.js`, `reportmodel.js`, `datamodel.js` |
| Side panel, *Activity* tab | `cockpit-ui/activity.js` | `runtimes.js`, `runlog.js` |
| Refresh, Publish and *Build with AI* dialogs | `cockpit-ui/dialogs.js`, `ai.client.js` | `cockpit.js`, `period.js`, `ai-chat.js`, `claude-kit.js` |
| *Add report*, uploads | `cockpit-ui/upload.js` | `/_upload_…` in `cockpit.js` |
| Workspaces | `cockpit-ui/workspaces.js` | `/_sets` in `cockpit.js`, the `/a/…` page in `server.js` |
| Schedules | `cockpit-ui/schedules.js` | `scheduleOf()` in `cockpit.js`, `period.js` |
| People, Groups, access overview | `cockpit-ui/people.js`, `groups.js`, `access.js` | `/_people`, `/_groups`, `/_grants` in `cockpit.js` |
| Data scopes, row-level security | `scopes.client.js`, `rls.client.js` | `scopes.js`, `scope-levels.js`, `rls.js` |
| Usage | `cockpit-ui/usage.js` | `usage.js` |
| Settings, Trash, branding, backup | `cockpit-ui/settings.js` | `cockpit.js`, `branding.js`, `backup.js` |
| Account settings, personal AI tokens | `cockpit-ui/account.js` | `/_profile` in `cockpit.js`, `mcp.js` |
| What happens on a click | `cockpit-ui/events.js` | – |
| Colours, spacing, layout | `cockpit-ui/cockpit.css` | – |
| Connections, Channels, Share links, Health | – (each is its own page) | `connectors.js`, `telegram.js`, `sharelinks.js`, `health.js` |
| Data entry (uploads and forms) | `datasets-entry.client.js`, `datasets-formfill.client.js` | `datasets.js` |
| Explore, Models, Catalog | `explore*.client.js`, `models.client.js`, `catalog.client.js` | `explore.js`, `models.js`, `metrics.js`, `query/` |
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

### Reading the code
- Plain JavaScript on Node.js 22: no framework, no TypeScript, no build step. JSDoc types, file by file, are welcome.
- State is kept in JSON files in the data folder; `atomic.js` writes them safely.
- Some names are short Vietnamese words: `quyen` access, `nhom` group, `bo` workspace, `ky` data period, `goi` package, `lich` schedule,
  `nguoi` person, `ve` draw, `ghi` write, `doc` read, `xoa` delete, `loi` error. New code uses English names.
- Tests are in `test/` and start a real Dixi on an empty folder: `npm ci`, then `npm test` in `src/app/`.
