# What Dixi does

Dixi publishes reports that an AI writes. You describe the report, an AI writes it as a web page, a person approves it, and
everyone opens the same link. Dixi runs on your own server, refreshes the numbers on a schedule and shows each person only the rows they may see.

![A report in Dixi: filters, four numbers with their change, and a chart](img/report.png)

It suits reports that come back every day, week or month and are read by many people. Dixi is free and open source, under the AGPL-3.0 license.

## How a report comes to life

1. **Connect data.** Dixi reads your database, warehouse or spreadsheet with a read-only account. See [connect-your-data.md](connect-your-data.md).
2. **An AI writes a draft.** Use Claude or ChatGPT through a connection, or copy a brief into any AI chat and paste the answer back.
3. **You approve it.** Publish shows what the draft changes and the numbers of the published version next to those of the draft.
4. **Dixi keeps it current.** Each refresh runs the same queries again. No AI is involved, so the calculation does not change from one day to the next.
5. **People open one link.** The link stays the same, on a computer or a phone.

[first-report.md](first-report.md) goes through all five steps with sample data.

## One run, many readers

Dixi runs the queries **once for each period** and publishes the finished report. Everyone who opens it gets that page.

- **More readers, same load on your database.** Opening a report sends no query, whether 10 or 500 people read it.
- **Filters work in the reader's browser.** The rows a person may see are already in the page.
- **The number does not move.** Everyone sees the figures of the same run. Lock a period and it shows the same figures next month.

This applies to reports published by period. Dashboards, Explore and live reports query the source when someone uses them, and a page with very
many rows opens slowly in the browser: summarize the data in the query first.

## Build

| | |
|---|---|
| **Build with AI** | Describe the report in your own words. Draft, preview, publish. |
| **Dashboard Builder** | Arrange charts, numbers and tables on a page yourself, then turn the dashboard into a report. |
| **Explore** | Drag fields to build a chart, drill down, look at the rows behind a number, save the analysis. See [explore-data.md](explore-data.md). |
| **Calculated fields** | Groups, ranges, ratios, last year. See [calculated-fields.md](calculated-fields.md). |
| **Move a report** | Rebuild a Power BI, Tableau, Looker or Excel report and compare every number with the old one. For Power BI, see first what moves over. See [move-a-report.md](move-a-report.md). |
| **Finished pages** | Upload a report you already have as one HTML file. |
| **Git** | Keep reports as files and send them from a command line or CI. See [git.md](git.md). |

![Explore: drag fields to build a chart](img/explore.png)

## Trust the numbers

- **Metrics catalog.** One definition of revenue for every report. A report that calculates it differently is marked. See
  [metrics-catalog.md](metrics-catalog.md).
- **Handbook.** What people at your company know and the data does not say, such as a store that was closed. Every connected AI receives it.
- **Approvals.** A change that can alter numbers can require a second person.
- **Locked periods.** Numbers that have been reported stay as they were.
- **History.** Who sent, approved and published each version, and a way back to an earlier one.

## Share

- **Row-level security.** One report, and each person receives only their own stores or regions. Dixi removes the other rows on the server, for
  the page, the Excel file and the email. See [data-scopes.md](data-scopes.md).
- **People and groups.** A new report is private until you share it. Roles are viewer, editor and owner.
- **Share links** for people without an account. They expire and can be revoked.
- **Delivery** by email, Telegram, Slack or Microsoft Teams, and alerts when a number crosses a limit. See [slack-teams.md](slack-teams.md).
- **Ask.** Readers ask questions beside a report. Dixi calculates the numbers; the AI chooses the calculation and writes the sentence. Off until you
  add your own key. See [ai-assistant.md](ai-assistant.md).

![One link: Ana sees the North, Ben sees the South](img/first-report-two-people.png)

## Run

- **On your server**, with Docker Compose. One virtual CPU and 2 GB of memory are enough to start. See [install.md](install.md).
- **Your sign-in.** Name and password, or single sign-on with Microsoft Entra ID, Google, Okta or another OpenID Connect provider.
- **Backups** every night, and a Health page that names what needs attention.
- **No telemetry.** Dixi sends nothing to its vendor by itself. If an admin adds a template your organisation bought, Dixi sends the e-mail address and code they type. An AI provider receives data only if you connect one.

## What Dixi does not do

- It is not a data warehouse, and it does not move or transform data between your systems. Prepare large tables in your database first.
- It is not made for live monitoring by the second. Reports refresh on a schedule; dashboards query the source when someone opens them.
- For free analysis of very large models by specialists, a traditional BI tool is still the better choice. Many teams keep one next to Dixi.
