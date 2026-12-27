# Roadmap

Priorities change with feedback – comment in Discussions.

## Now
- One-command install with demo data (`docker compose up`)
- Connectors: BigQuery, Databricks, Snowflake, PostgreSQL, MySQL, SQL Server, Oracle, ClickHouse, Redshift, Athena, Trino, Google Sheets, Excel 365,
  files on S3 / Google Cloud Storage, CSV/JSON from a URL, uploaded files
- Semantic layer: metrics, dimensions, relationships
- Explore: drag-and-drop analysis on the semantic layer, with calculated fields, comparisons over time and saved analyses
- For analysts: median, percentiles and standard deviation, totals of totals, trend lines, cohorts, what-if parameters and forecasts
- Chart gallery: 49 charts, with when to use each one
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

## Next: a base that others can build on

These four come first, because everything else gets easier with them. [Where the architecture is going](docs/architecture.md#where-it-is-going)
describes each one.

1. **Report format** with a version number and a schema, so any tool can check a report
2. **Charts:** one way to declare a chart in Explore, dashboards and reports, and one file per chart type
3. **Connectors:** one file per data source
4. **Channels:** one file per delivery channel

## Next: for analysts
- Grouping by a calculated total, such as customers by number of orders
- Forecasts that know holidays which move between months
- Open a chart of a report in Explore, with the same metric and filters
- All charts of the library in Explore

## Next: smaller
- Warning when a table is not covered by row-level security
- Delivery channel: Zalo
- More report templates (retail, education, HR, finance)

## Later
- ClickHouse connector
- Public template gallery with community submissions

Items marked `help wanted` in Issues are good to pick up.
