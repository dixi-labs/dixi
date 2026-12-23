# Documents for customers

These guides are also served inside Dixi (`help/<name>`). They are written for the customer's
administrator: English, no internal names, example addresses only (`dixi.example.com`).

| Document | When the customer needs it |
|---|---|
| [`install.md`](install.md) | Installing, sign-in for people, upgrade, backup, own reverse proxy, troubleshooting. Read this first |
| [`try-locally.md`](try-locally.md) | Evaluating Dixi on a Mac, a Windows PC (WSL 2) or a test server before a real installation |
| [`first-report.md`](first-report.md) | Right after installing: an AI writes a report from the sample data, you publish it, and two people open the same link and see different numbers. No database needed |
| [`sign-in-connections.md`](sign-in-connections.md) | Before using “Sign in with Microsoft / Google / Databricks” on the Connections page: OAuth app registration with each provider, the `.env` settings, troubleshooting |
| [`connect-your-data.md`](connect-your-data.md) | Adding data: the three methods (connect a source, upload a file, upload a finished report), the setup for each of the 9 connection types (read-only account, firewall, grants), and common causes of a failed test. Also served inside Dixi at `help/connect-your-data` |
| [`metrics-catalog.md`](metrics-catalog.md) | One definition per metric: company metrics, department metrics, metric descriptions in reports, checks before Publish and after each refresh |
| [`data-scopes.md`](data-scopes.md) | Before limiting which rows each person sees: the shared table, the Excel file, and the HR view the customer creates in their own database |
| [`ai-assistant.md`](ai-assistant.md) | Before turning on **Ask** beside reports: the account and key with an AI provider, what leaves the server, limits, troubleshooting |
| [`move-a-report.md`](move-a-report.md) | Rebuilding a report from Power BI, Tableau, Looker or Excel: exporting the old numbers, comparing them with the new report, publishing |
| [`slack-teams.md`](slack-teams.md) | Before sending alerts or report links to Slack or Microsoft Teams: creating the webhook on each side, adding it to Dixi, troubleshooting |
| [`calculated-fields.md`](calculated-fields.md) | Making new fields in Explore: formulas with IF, text and date functions, groups and ranges, comparing with last year or the previous period |
| [`user-guide.md`](user-guide.md) | For the people who use Dixi: page 1 reading reports (open, periods, print, Excel), page 2 managing them (new period, refresh, share, schedule, email) and the company handbook. Intended to be forwarded to these users |
| [`vi-xem-bao-cao.md`](vi-xem-bao-cao.md) | In Vietnamese, for people who read reports: one page to forward |
| [`vi-lam-bao-cao.md`](vi-lam-bao-cao.md) | In Vietnamese, for people who build reports: describe, preview, check, publish, share |
| [`release-notes.md`](release-notes.md) | Before every upgrade: what changed, and whether a backup is required first |

