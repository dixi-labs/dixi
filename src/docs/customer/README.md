# Documents for customers

These guides are also served inside Dixi (`help/<name>`) and on usedixi.com/docs, as the parts **Users** and **Admins**. The part
**Developers** of the website is in [docs](../../../docs). Which guide belongs to whom is set in `GROUPS` of the help module. They are written for the customer's
administrator: English, no internal names, example addresses only (`dixi.example.com`).

| Document | When the customer needs it |
|---|---|
| [`what-dixi-does.md`](what-dixi-does.md) | First, to see what Dixi covers and what it does not: one page with a link to the guide for each part |
| [`where-to-start.md`](where-to-start.md) | For somebody who has never made a report: from a question to three to five numbers, what one row is, one number by hand, and only then the AI. Leads to the four examples |
| [`case-raw-file.md`](case-raw-file.md) | Example 1: a file with raw data (an export, a data set) becomes a report |
| [`case-first-metrics.md`](case-first-metrics.md) | Example 2: the data is in a database and nobody knows which numbers to show: an interview, five metrics in the Catalog, a report on top |
| [`case-weekly-excel.md`](case-weekly-excel.md) | Example 3: the Excel report that is rebuilt every week |
| [`case-no-data.md`](case-no-data.md) | Example 4: a question but no data: a form on the phone, then a report |
| [`first-report.md`](first-report.md) | Right after installing: an AI writes a report from the sample data, you publish it, and two people open the same link and see different numbers. No database needed |
| [`read-reports.md`](read-reports.md) | For everyone who opens reports: the list, periods, print, Excel, what to do when a number looks wrong. One page to forward |
| [`build-reports.md`](build-reports.md) | For people who build reports: describe, preview, check, publish, share, change |
| [`user-guide.md`](user-guide.md) | For the people who do more than read: part 2 exploring data and building charts, part 3 managing reports (new period, refresh, share, schedule, email) and the company handbook. Intended to be forwarded to these users |
| [`move-a-report.md`](move-a-report.md) | Rebuilding a report from Power BI, Tableau, Looker or Excel: exporting the old numbers, comparing them with the new report, publishing |
| [`metrics-catalog.md`](metrics-catalog.md) | One definition per metric: company metrics, department metrics, import from dbt, metric descriptions in reports, checks before Publish and after each refresh |
| [`calculated-fields.md`](calculated-fields.md) | Making new fields in Explore: formulas with IF, text and date functions, groups and ranges, comparing with last year or the previous period |
| [`git.md`](git.md) | Keeping reports in git: folder layout, first pull, push by hand, GitHub Actions and GitLab CI, how to go back, limits |
| [`connect-your-data.md`](connect-your-data.md) | Adding data: the three methods (connect a source or a SharePoint folder, upload a file with cleaning steps, upload a finished report), the setup for each of the 9 connection types (read-only account, firewall, grants), and common causes of a failed test. Also served inside Dixi at `help/connect-your-data` |
| [`who-can-do-what.md`](who-can-do-what.md) | Before giving roles: viewer, editor, owner and admin side by side, what only admins do, what Dixi protects and what the customer protects |
| [`data-scopes.md`](data-scopes.md) | Before limiting which rows each person sees: the shared table, the Excel file, and the HR view the customer creates in their own database |
| [`add-row-security.md`](add-row-security.md) | A report is in use and from now on each person may see only their own rows: the table in the database (columns, how to fill it in, the daily sync), the change to the report, the checks, what changes for readers |
| [`slack-teams.md`](slack-teams.md) | Before sending alerts or report links to Slack or Microsoft Teams: creating the webhook on each side, adding it to Dixi, troubleshooting |
| [`ai-assistant.md`](ai-assistant.md) | Before turning on **Ask** beside reports: the account and key with an AI provider, what leaves the server, limits, troubleshooting |
| [`try-locally.md`](try-locally.md) | Evaluating Dixi on a Mac, a Windows PC (WSL 2) or a test server before a real installation |
| [`install.md`](install.md) | Installing, sign-in for people, upgrade, backup, own reverse proxy, troubleshooting. Read this first |
| [`sign-in-connections.md`](sign-in-connections.md) | Before using “Sign in with Microsoft / Google / Databricks” on the Connections page: OAuth app registration with each provider, the `.env` settings, troubleshooting |
| [`release-notes.md`](release-notes.md) | Before every upgrade: what changed, and whether a backup is required first |
