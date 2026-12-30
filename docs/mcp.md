# Connect an AI client (MCP)

Let Claude, ChatGPT or another AI app read your metrics, build reports and send drafts, with the rights of the person who signed in.

Dixi has an MCP server at `https://<your-dixi>/mcp` (Streamable HTTP). An AI client reads metrics and models through it, checks numbers and sends
report drafts. It acts as the person who signed in, with the same rights and the same rows.

## Connect

| Client | How |
|---|---|
| Claude (web, desktop, mobile) | Settings → Connectors → Add custom connector → paste the address → sign in with your Dixi account |
| Claude Code | `claude mcp add --transport http dixi https://<your-dixi>/mcp` |
| Another client with OAuth | The address is enough: Dixi announces its sign-in at `/.well-known/oauth-protected-resource` |
| A script or a client without OAuth | A personal token from **Account → AI access**, sent as `Authorization: Bearer dixi_…` |

A client that is configured with a file:

```json
{ "mcpServers": { "dixi": { "type": "http", "url": "https://<your-dixi>/mcp" } } }
```

The administrator can turn the server off, see [Installing Dixi](https://usedixi.com/docs/install).

## Tools

*Read* tools work with every token. *Edit* tools need a token that may edit, and the Editor role on the report.

| To | Tools | Token |
|---|---|---|
| Read reports | `list_reports`, `get_report`, `get_data_model`, `query_report_data`, `get_build_status`, `get_run_log` | Read |
| Use certified metrics | `list_metrics`, `get_metric`, `query_metrics`, `metric_sql`, `check_metrics` | Read |
| Explore models | `list_models`, `query_view`, `explain_view` | Read |
| Look at a source | `list_connections`, `describe_connection`, `query_connection` | Read |
| Know the company | `get_handbook` | Read |
| Prepare a report | `get_authoring_guide`, `plan_refresh`, `search_charts`, `list_templates`, `get_template` | Read |
| Send a draft | `create_report`, `propose_change`, `get_package`, `compare_numbers`, `propose_metric` | Edit |
| Refresh | `rebuild`, `backfill` | Edit |
| Dashboards | `list_dashboards`, `get_version` | Read |
| Change a dashboard | `save_version`, `set_dashboard_status` | Edit |

`get_package` also reads a new report that was never published, for its sender and the admins, and `draft: true` reads the draft that waits on a published
report. A page that Dixi made from a dashboard is left out of `files`, because it holds about 400 KB of shared scripts. The answer has `page` instead:
what each chart shows, what people wrote on it, and a `page` block to start from. `propose_change` puts the page back when the answer keeps it.

## What it never does

- Publish. A report arrives as a draft and a person publishes it.
- Change access, connections, admins or schedules, or delete anything.
- Run code on the server. A package may hold `spec.json`, SQL that only reads, and a page.

Rights are checked on every call: when a person loses access to a report, the next call fails. Every call is logged.

## Secrets on the server

An AI client never gets a secret of the server: `list_connections` returns names and types, no passwords. The MCP server is part of Dixi, not a separate
program, so it needs no secrets of its own. A scanner that reads the code finds four that Dixi uses:

| Name | What it is for | Who sets it |
|---|---|---|
| `DIXI_SECRET_KEY` | Encrypts what Dixi stores: connection passwords, bot tokens, the key of your AI provider | `install.sh` |
| `DIXI_PROXY_SECRET` | Proves that a request comes from your sign-in proxy | `install.sh` |
| `DIXI_IDENTITY_KEY` | Signs who the viewer is, inside Dixi | Dixi, new at every start |
| `DATABRICKS_CLIENT_SECRET` | Signs in to Databricks as a service principal. Optional | You, only if you need it |

More about each: [Settings in .env](../src/docs/customer/settings.md#secrets).

## Limits

| | |
|---|---|
| Calls | 120 per minute and token |
| Drafts | 10 per report and day |
| Rows in one answer | 500 |

## Prompts to try

- “List the Dixi reports I can open and say in one line what each shows.”
- “Using the Store performance model, draft a weekly revenue report by region against last year.”
- “Rebuild this Power BI report in Dixi. Read its old numbers with `compare_numbers` and correct what differs.”
