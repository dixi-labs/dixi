# Roadmap

Priorities change with feedback – comment in Discussions.

## Now
- One-command install with demo data (`docker compose up`)
- Connectors: BigQuery, Databricks, Snowflake, PostgreSQL, MySQL, SQL Server, Google Sheets, Excel 365, CSV/JSON from a URL, uploaded files
- Semantic layer: metrics, dimensions, relationships
- Explore: drag-and-drop analysis on the semantic layer, with calculated fields, comparisons over time and saved analyses
- Company handbook: approved business rules, sent to every AI that builds reports
- Row-level security per person and group, preview “view as”
- MCP server for Claude, ChatGPT and other agents
- Publish shows what a draft changes, with the old and the new numbers; optional approval by a second person
- Editors send new reports as drafts: SQL that only reads and a page. An admin sees what it reads and publishes it
- Ask beside a report: answers calculated by Dixi, with your own AI key
- Move a report from another tool: old numbers compared with the new ones before Publish
- Alerts on a number, and delivery through Telegram, Slack, Microsoft Teams and email
- Dataset preview (first rows, row counts) in the report Data tab
- Refresh-time statistics (median, slowest) per report

## Next
- Warning when a table is not covered by row-level security
- Delivery channel: Zalo
- More report templates (retail, education, HR, finance)

## Later
- ClickHouse connector
- Plugin API for connectors and channels
- Public template gallery with community submissions

Items marked `help wanted` in Issues are good to pick up.
