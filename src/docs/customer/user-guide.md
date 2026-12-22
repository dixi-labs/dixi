# Dixi user guide

This guide has two pages: the first for everyone who **reads** reports, the second for people who **manage** them
(editors and report owners). Your Dixi administrator provides the address, for example
`https://dixi.example.com`, and the sign-in method.

---

## Page 1: Reading reports

**Your report list.** After you sign in, **Reports** lists only the reports shared with you. Each row shows:

| On the row | Meaning |
|---|---|
| `A001`, `A002` … | The report's code. It never changes and can be used as a reference in messages. |
| **Today** … | Data freshness: green is current, amber and red are older. Point to the badge to see the exact age. |
| Date picker | The data period. Older periods remain available (the last 24 of each report). |
| **Open** | Opens the report in a new tab, for the selected period. |
| **⋯** | **Print / PDF** and **Download data (Excel)**, for the selected period. |

**Find a report.** Enter a name, code or tag in the search box at the top (keyboard shortcut: `/`).
**Group by** and the sort menu change how the list is arranged; **Workspaces** groups reports by team or topic.

**Inside a report.** Filters, tabs and charts belong to the report itself and work like any web page. Links to a
report (`/r/<report>`) can be bookmarked and sent to colleagues: each person sees only what they are permitted to see.

**Print or save as PDF.** **⋯ → Print / PDF** opens the report with the print dialog. Choose **Save as PDF** as the
printer. Wait for the charts to appear before printing a long report.

**Download the data.** **⋯ → Download data (Excel)** exports the data behind the report, one sheet per table.
Reports uploaded as a finished page may have no data to download; Dixi shows a message in this case.

**Row-level security.** Some reports show each person only their own region, store or team. Printing,
the Excel download and emails follow the same rule: no one receives rows they are not permitted to see.

**Reports by email.** You may receive a report by email after each refresh, or on a fixed day. The email contains a
link and, in some cases, the data as an Excel file. The link requires you to sign in as usual.

**Common problems**

| Problem | What to do |
|---|---|
| A report a colleague mentioned is not in your list | Ask its owner (or your Dixi administrator) to share it with you. Access can have an end date and may have expired. |
| The numbers appear outdated | Check the freshness badge and the date picker: an older period may be selected. |
| The report says “No data access” or shows an error | Inform the report's owner: the data source needs attention. |

---

## Explore: build your own view

**Explore** (left menu, Data) opens on the models shared with you.
- Select the model at the top left. Its fields are listed on the left: dimensions (text, dates) and measures (numbers).
- **Double-click** a field, or **drag** it to Columns or Rows. Drag a field to **Color** to split by it.
- For a chart suggestion, select several fields with Ctrl-click, then select a chart in **Show Me** on the right.
- **Filter:** drag a field to Filters. Choose values, Top N, or a relative date such as Last 12 months.
- **Ask:** enter a question in the box above the shelves, e.g. *revenue by month last 12 months* or *top 5 stores by
  gross profit*, and press Enter. The fields are added to the shelves, where you can change them.
- **Click a bar or a cell** to keep only that value, exclude it, drill down, view the underlying rows, or use **Explain…** to see why
  it differs from the previous one.
- **▾ on a field** changes the aggregation, the date level, the sort, or adds a quick table calculation.
- **Share** copies a link to the view; people who open it see only the rows they are permitted to see.
- **Add to dashboard** puts the view on a dashboard. The dashboard shows live numbers. In **View** mode, click a chart to
  filter the others, or click **↓** to drill down.
- **Create a report from a dashboard:** Dashboard Builder → **Versions** → **Make report draft** (admins). The report embeds the
  numbers the charts need, so readers can also filter and drill down. Check the preview, then click **Publish** in Reports.

You see only the models, fields and rows the model owner shared with you. Contact the model owner if an item is missing.

## Page 2: Managing reports (editors and owners)

**Open the management panel.** Click the report's row, or **⋯ → Manage**. Tabs: **Overview · Sharing · Schedule ·
Data · Activity · History**.

**Publish a new period (report uploaded as a file).** **Overview → Update this report** (or **⋯ → Upload new
version**): choose the `.html` file, set the **Data period** (for a monthly report, the first day of the month),
then click **Upload**. Select **Overwrite existing period** only to replace a period that is already published.

**Refresh a report connected to a data source.** **⋯ → Refresh data**, or **Overview → Refresh…**:

- **Latest data** reads all data available to date and replaces today's version.
- **One past date** requires the **last** day the data should cover; the first day is determined by the report (for example the
  1st of that month). Dixi shows the dates each query will read and the period it replaces before the refresh runs.
  Only the report owner can replace a past period, and a reason is required. The replaced version is kept for 30 days under
  **Periods → Replaced versions**, with **Restore**.
- **Multiple past dates** refreshes every day between two dates, one at a time. Use it to build the history of a new report, or
  after a correction at the source. Dixi shows the number of runs, the estimated duration and the dates skipped. Progress and
  **Stop** are in **Overview**.
- A source that holds only the current state (stock on hand, a Google Sheet) cannot be refreshed for a past date.

The line at the top of the report shows the days covered by the numbers and the time they were read; **to date** means the month
(or week, or day) was not yet complete. The badge in the list is based on the last day available in the source, not on the day
of the refresh. **Periods** lists the published periods, with **Open** and **Delete** for each. **Lock** marks a version as
final, for numbers that have been reported: it cannot be refreshed, replaced or removed until the owner unlocks it.

**Key figures by run** (when the package writes a log) shows the main figures of every run side by side, with the change
from the same run on the previous day, and a .csv download.
A change to the calculations requires a new package: **Update report package → Upload new package**, check the
preview, then click **Publish**. **History** keeps every package version; **Use this version** restores an earlier one.

**Share.** **Sharing** tab:
- **General access:** *Only people added*, or *Everyone at* your organization.
- **Add a person or group**, then a role: **Viewer** (reads), **Editor** (updates and shares), **Report owner**.
- **Access until** grants access for a limited time (a consultant, an audit) and ends it automatically.
- **Recent access changes** lists each change and its author.
Groups are recommended over individual people: a new team member then only needs to be added to the group.

**Schedule.** **Schedule** tab: **Daily**, **Weekly**, **Monthly** or **Specific dates**, and the run times (**+ Add a
time** for several a day), then **Save schedule**. With several runs a day, choose whether every run is kept as a separate
version (for example 10:00 and 15:00 in the period list) or the last run replaces the earlier ones. **Today** shows which
runs are complete, being retried or missed. **Pause all** stops the schedule without deleting it. Under **E-mail this report**,
**+ Schedule email** sends the report after each refresh or on fixed days: the link only, the data as Excel, or
the report file. Only people who have access to the report receive it. Email must first be set up by your administrator.

**Alerts.** At the bottom of the **Schedule** tab, admins add a message (Telegram, Slack or Teams) for when a number crosses a limit: select the
number, the rows it counts (for example the latest day, region North), the condition and the channel. The current value is shown
next to the limit. **Send test** shows the message in the channel before you save. Alerts are checked after every refresh, not
between refreshes, and not when the source delivered only part of the data.

**Usage.** **Activity** shows the views in the last 30 days, the viewers, and the recent refreshes with their
results. A report without views is a candidate for retirement.

**Delete and restore.** A deleted report is kept in **Trash** for 30 days and can be restored with its code and
sharing settings. After 30 days it is permanently deleted.

**Verify numbers.** **Explore** (left menu) lets editors filter, group and total a table, or the data inside
a report, without writing SQL, and **Compare** a figure with its source table, group by group.

**Move a report from another tool.** **Add report → Move from another tool** compares the numbers of the old report with the new one
before it is published. For a report that is already in Dixi: **Overview → Compare with the old report**. See `move-a-report.md`.

**Recommended practices**

- Set the correct period when you upload: readers select periods by date.
- Share with groups, set an end date for temporary access, and check **Activity** before deleting.
- When a refresh fails, the row shows the reason, including the name of any connection that needs a new sign-in.
