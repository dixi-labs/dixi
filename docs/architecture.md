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
| Publishing, access, workspaces | `server.js`, `cockpit.js` |
| Row-level security | `rls.js`, `scopes.js`, `scope-levels.js` |
| MCP server | `mcp.js`, `oauth.js` |
| Share links | `sharelinks.js` |
| Channels | `email.js`, `telegram.js` |
| Builder | `builder/`, `dashboards.js`, `dash-report.js` |
| Sign-in layer | `dixi-auth.js`, `signin.js` (the proxy in front proves who the person is) |
