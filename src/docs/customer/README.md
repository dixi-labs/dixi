# Documents for customers

These guides are also served inside Dixi (`help/<name>`) and on usedixi.com/docs, as the parts **Users** and **Admins**. The part
**Developers** of the website is in [docs](../../../docs). Which guide belongs to whom is set in `GROUPS` of the help module. They are written for the customer's
administrator: English, no internal names, example addresses only (`dixi.example.com`).

| Reader and group | Document | What it is about |
|---|---|---|
| **Users** · Start here | [`what-dixi-does.md`](what-dixi-does.md) | Reports written by AI, checked by a person, read through one link. |
|  | [`quick-start.md`](quick-start.md) | Run Dixi on your own computer, with sample data. |
|  | [`where-to-start.md`](where-to-start.md) | Never made a report? From a question to the right numbers, and four examples to choose from. |
|  | [`first-report.md`](first-report.md) | An AI writes a report from sample data, you publish it, and two people open one link and see different numbers. |
| **Users** · Learn by example | [`case-raw-file.md`](case-raw-file.md) | From an export or a data set to a report that somebody can plan with. |
|  | [`case-first-metrics.md`](case-first-metrics.md) | Let an AI interview you, agree on five metrics, put them in the Catalog, build the report. |
|  | [`case-weekly-excel.md`](case-weekly-excel.md) | Explain a messy file once. After that, Monday is one upload. |
|  | [`case-no-data.md`](case-no-data.md) | Turn a complaint into a form, collect for a week, and answer it. |
| **Users** · Read and explore | [`read-reports.md`](read-reports.md) | Open, filter, print and download reports. One page to forward to colleagues. |
|  | [`explore-data.md`](explore-data.md) | Drag fields, filter, drill down, look at the rows, save and share the view. |
|  | [`choose-a-chart.md`](choose-a-chart.md) | Which chart answers which question, and how to set it up. |
|  | [`calculated-fields.md`](calculated-fields.md) | Groups, ranges, ratios, last year. |
|  | [`find-trends.md`](find-trends.md) | Forecasts, clusters, tests, unusual values. |
|  | [`write-sql.md`](write-sql.md) | Query a connection, and turn the result into a chart. |
| **Users** · Build reports | [`build-reports.md`](build-reports.md) | Describe a report, check the preview, publish it and share it. |
|  | [`create-a-model.md`](create-a-model.md) | Name the fields of a table, connect tables, and decide who explores them. |
|  | [`data-entry.md`](data-entry.md) | Upload a file, clean it, or collect rows with a form. |
|  | [`design-reports.md`](design-reports.md) | Your colors in every dashboard and report, and a DESIGN.md that every AI follows. |
|  | [`add-an-app.md`](add-an-app.md) | A calculator, a checklist or another small tool beside the reports. |
|  | [`use-a-template.md`](use-a-template.md) | Start from a report that already works, and show yours to others. |
|  | [`move-a-report.md`](move-a-report.md) | Rebuild a Power BI, Tableau or Excel report and compare the old numbers with the new ones. |
|  | [`metrics-catalog.md`](metrics-catalog.md) | Agree on one definition of revenue for every report. Import definitions from dbt. |
|  | [`reference-figures.md`](reference-figures.md) | Compare every refresh with a total you know is right. |
|  | [`handbook.md`](handbook.md) | The rules behind the numbers, for people and for the AI. |
| **Users** · Publish and manage | [`publish-a-report.md`](publish-a-report.md) | What Publish checks, who may do it, and how to go back. |
|  | [`share-a-report.md`](share-a-report.md) | People, groups, workspaces, and links without an account. |
|  | [`refresh-a-report.md`](refresh-a-report.md) | New numbers, past periods, and what to do when a refresh fails. |
|  | [`schedule-a-report.md`](schedule-a-report.md) | Refresh by the clock, send by email or to a channel, get an alert. |
|  | [`manage-reports.md`](manage-reports.md) | Topics, favorites, who reads it, delete and restore. |
| **Admins** · Install and run | [`install.md`](install.md) | Requirements, sign-in, upgrade, backup, security checklist. |
|  | [`settings.md`](settings.md) | Every setting of the server, with its default. |
|  | [`maintain-dixi.md`](maintain-dixi.md) | What needs attention, memory, messages when something fails. |
|  | [`release-notes.md`](release-notes.md) | What changed in each version. |
| **Admins** · Connect data | [`connect-your-data.md`](connect-your-data.md) | Choose a source, add it, and find out why a test fails. |
|  | [`sign-in-connections.md`](sign-in-connections.md) | Register “Sign in with Microsoft / Google / Databricks”. |
| **Admins** · Data sources | [`connect-postgresql.md`](connect-postgresql.md) | A read-only user, the firewall, the fields. |
|  | [`connect-mysql.md`](connect-mysql.md) | A read-only user, the firewall, the fields. |
|  | [`connect-sql-server.md`](connect-sql-server.md) | A read-only SQL login, also for Azure SQL. |
|  | [`connect-oracle.md`](connect-oracle.md) | Version 12.1 or later, by service name. |
|  | [`connect-clickhouse.md`](connect-clickhouse.md) | A server of your own or ClickHouse Cloud. |
|  | [`connect-bigquery.md`](connect-bigquery.md) | A service account with two roles. |
|  | [`connect-snowflake.md`](connect-snowflake.md) | A service user with a key pair. |
|  | [`connect-databricks.md`](connect-databricks.md) | A SQL warehouse, with a service principal or a token. |
|  | [`connect-redshift.md`](connect-redshift.md) | A cluster or a serverless workgroup. Beta. |
|  | [`connect-athena.md`](connect-athena.md) | A data lake on S3 with Glue. Beta. |
|  | [`connect-trino.md`](connect-trino.md) | One catalog per connection, also for Starburst. |
|  | [`connect-s3-files.md`](connect-s3-files.md) | CSV, Parquet and JSON files in a bucket, as tables. |
|  | [`connect-google-sheets.md`](connect-google-sheets.md) | By public link, sign-in or service account. |
|  | [`connect-excel-365.md`](connect-excel-365.md) | One file, or all files of a folder in SharePoint or OneDrive. |
|  | [`connect-url.md`](connect-url.md) | Any address that returns CSV or JSON. |
| **Admins** · Access and security | [`who-can-do-what.md`](who-can-do-what.md) | The roles, what only admins do, and what Dixi protects. |
|  | [`data-scopes.md`](data-scopes.md) | Row-level security in one table, for all reports. |
|  | [`add-row-security.md`](add-row-security.md) | A report is in use and everyone sees everything. Limit it by person, with the table in your database. |
| **Admins** · Channels and AI | [`slack-teams.md`](slack-teams.md) | Send alerts and report links to a channel. |
|  | [`ai-assistant.md`](ai-assistant.md) | Let readers ask questions beside a report, with your own AI key. |
| **Developers** · Build on Dixi | [`git.md`](git.md) | Send reports from a command line or CI. |

## How a guide is written

One page answers one question. The title starts with a verb, is the name in the menu too, and is the same in Dixi and on the website. Then:

1. One sentence: what the reader has at the end.
2. **For** whom it is, and what they **need** first.
3. The steps, with the exact words of the screen in bold.
4. How to **check** that it worked.
5. **Common problems**: the message in the app, and what to do.
6. **Next**: two or three links.

A page longer than about 2,000 words is split. A new source gets a page of its own (`connect-<source>.md`) and a row in `connect-your-data.md`. A new setting goes
into `settings.md`; a test compares it with `.env.example`. What is not released yet is marked **From version x.y** where it is described, and stands under
*Next version* in `release-notes.md`. When a page is split or renamed, its old address goes into `MOVED` of the help module.

The pictures are in `img/` and are shown on the Help page of Dixi as well (**Help & guides** in the avatar menu). Every guide has pictures, except the release notes and the list of settings.

The sample files of the four examples are in `files/` (fictional data; the Help page and the website serve them).
