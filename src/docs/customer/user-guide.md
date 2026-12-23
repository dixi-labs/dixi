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
| **Today** … | Data freshness: green is current, amber and red are older. A weekly or monthly report shows its period instead, e.g. **Nov 2026**. Point to the badge to see the exact age. |
| Date picker | The data period, on a report with **Snapshots**. Any other report always opens its latest data. |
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
| A report a colleague mentioned is not in your list | Open the link you were sent and click **Request access**: the request goes to the report owner. Without a link, ask its owner or your Dixi administrator. Access can have an end date and may have expired. |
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
- **Several marks at once:** drag a frame around bars, points or cells, or Ctrl-click them (on a phone: tap a mark → **Select several
  marks**). The bar under the chart then offers **Keep only**, **Exclude**, **Group…** and **Compare**, either with everything else in the
  view or with a second selection. Compare shows which fields make the difference, with the share of each value in both groups.
  A selection that is not a block becomes a field named **Selection**, which the filter uses. Esc clears the selection.
- **PNG** downloads the chart as an image, with its title, filters and legend, on white. In a dashboard (**View** mode) and in reports
  made from one, point at a chart and click **⤓** in its corner. **CSV** downloads the numbers.
- **▾ on a field** changes the aggregation, the date level, the sort, or adds a quick table calculation.
- **Create calculated field** makes a new field: a group such as `IF [Net sales] >= 500 THEN "Large" ELSE "Small" END`, or a measure such
  as `SUM([Gross profit]) / SUM([Net sales])`. See `calculated-fields.md`.
- **Save** (or Ctrl+S) keeps your views under a name, as an **analysis**. It opens on any device from the **Analyses** tab. See below.
- **Share** copies a link to a view you have not saved, or shares a saved analysis. People see only the rows they are permitted to see.
- **Add to dashboard** puts the view on a dashboard. The dashboard shows live numbers. In **View** mode, click a chart to
  filter the others, or click **↓** to drill down.
- **Create a report from a dashboard:** Dashboard Builder → **Versions** → **Make report draft** (admins and editors who own the models it uses). The report embeds the
  numbers the charts need, so readers can also filter and drill down. Check the preview; an admin then clicks **Publish** in Reports. The dialog
  shows when the report will refresh; change the time or turn it off there.

You see only the models, fields and rows the model owner shared with you. Contact the model owner if an item is missing.

### Treemap, box plot, map and dual axis

Select the fields, then the chart in **Show Me**. The same charts are in the **Marks** list.

| Chart | Use it for | How it reads your fields |
|---|---|---|
| **Treemap** | Shares of many values | Area = Size. Values of the Color field stay together. Values that are empty, zero or below zero are not drawn, and the chart says how many. |
| **Box plot** | How values spread, and which stand out | One box per value on Columns, one point per value on Detail (such as a day). The box is the middle half with the median; the whiskers reach the furthest values within 1.5 times its height. Points beyond them are orange. Above 200 points per box only those are drawn. |
| **Map** | Where values are | Needs number fields named latitude and longitude (or lat, lng) in the model. Points only: there is no background map and no country or province shapes. |
| **Dual axis** | Two measures of different size, such as sales and orders | Two measures on Rows: columns on the left axis, a line on the right axis (points when Columns is not a date). Both axes have zero at the same height. Average and target lines belong to the left axis. |

On a dual axis, the point where the line crosses the columns has no meaning: it depends on the two scales.

### Worth a look

An empty view of a model lists up to 6 points that fall outside their own usual range: a day without rows, a day or a week far from the
ones before, or a value (such as a store) whose share of the last complete month changed, stopped or is new. **Open** draws the point in its
history. **Explain…** also shows which fields moved.

- A day is compared with the same weekday of the 8 weeks before, a week with the 12 weeks before, and a share with the 12 months before.
  The last day of the data is left out, because it may still be filling up. In a season the last week can be listed although it is expected.
- It is arithmetic, not AI, and says nothing about the cause. Holidays that move between years are not taken into account.
- It needs a date field and at least 28 days of data. Up to 2 measures that add up and 3 text fields with at most 60 values are checked.
- It sends up to 5 queries per model every 4 hours, shared by people who see the same rows. The model owner can turn it off:
  **Models → the model → Restrictions → Worth a look**.

### Saved analyses

- An analysis holds all view tabs of one model (up to 20). It stores **how you look at the data, not the numbers**: opening it asks the
  source again. To keep the numbers of a day, make a report.
- A dot next to the name means **unsaved changes**. They stay in this browser until you click **Save**, or **▾ → Discard changes**.
- **▾** next to Save: save a copy, rename, **Versions** (the last 20 saves, with a **Restore** button) and share.
- **Share…** lets people, groups or all signed-in users **view** or **edit**. It does not share the model: Dixi tells you who cannot open
  the analysis yet, so that you can ask the model owner first.
- **Two people editing:** if somebody saved after you opened the analysis, your save is not applied. Save yours as a copy, or open theirs.
- **Values outside a person's scope** (row-level security) are removed from filters and groups before the analysis is sent to them. Such a
  person saves changes as a copy. Names that you type, such as the name of a view, are shown to everyone the analysis is shared with.
- **Delete** (Analyses → ⋯) moves it to the trash for 30 days.

## Page 2: Managing reports (editors and owners)

**Open the management panel.** Click the report's row, or **⋯ → Manage**. Tabs: **Overview · Sharing · Schedule ·
Data · Activity · History**.

**Publish a new period (report uploaded as a file).** **Overview → Update this report** (or **⋯ → Upload new
version**): choose the `.html` file, set the **Data period** (for a monthly report, the first day of the month),
then click **Upload**. Select **Overwrite existing period** only to replace a period that is already published.

**Snapshots.** By default a report keeps only its **latest** data: each refresh or upload replaces the previous one, and its link has no
date in it. The report owner can turn on **Overview → Snapshots** to keep a version of each period, which readers then pick by date:

- One version per day: a second refresh of the same day replaces the first.
- One version per run, when the schedule has several times a day and **every run** is kept (Schedule tab). For a report uploaded as a
  file, enter a **Time** with the date.
- Turning Snapshots off deletes nothing. Earlier versions stay in **Overview** until you delete them. An old link that names a date no longer kept opens
  the latest data.

**Refresh a report connected to a data source.** **⋯ → Refresh data**, or **Overview → Refresh…**:

- **Latest data** reads all data available to date and replaces today's version.
- **One past date** (reports with Snapshots only) requires the **last** day the data should cover; the first day is determined by the report (for example the
  1st of that month). Dixi shows the dates each query will read and the period it replaces before the refresh runs.
  Only the report owner can replace a past period, and a reason is required. The replaced version is kept for 30 days under
  **Periods → Replaced versions**, with **Restore**.
- **Multiple past dates** (reports with Snapshots only) refreshes every day between two dates, one at a time. Use it to build the history of a new report, or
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
preview, then click **Publish**. **History** keeps every package version; **Use this version** goes back to one that was
published before. A version that never was opens as a draft instead.

**New reports from editors.** Anyone who can edit at least one report can build a new one with **Build with AI**, a connected AI or **Make report draft**.
- **What it may contain:** SQL that only reads, and a page. Code that runs on the server is refused. It reads only connections the person may use.
- **Who sees the draft:** the sender and the admins, under **Reports → Drafts**. The sender can send a corrected version with the same code, refresh the
  draft or discard it. A code that is used by another draft, or was used by another report before, is refused.
- **Admins** see who sent it, the reason, the connections and the SQL of each query, then publish or discard it. With `DIXI_SMTP_*` set, the
  admins receive an email when the draft is ready, and the sender when it is published.
- **After publishing** the sender is the report owner and shares it.

**Before you publish.** The Publish dialog and the page of the draft show, in this order:
- **Why:** the words of the sender, who may be an AI assistant.
- **What changed.** *Check carefully* lists what can alter numbers: formulas, SQL, filters, connections, dates, row-level security, number format,
  page code. *Appearance only* lists titles, texts, order, size and chart types.
- **Numbers:** every metric in the published version and in the draft, for the latest complete period and the period that differs most, with the item that
  moved most. Only dates that both versions have are compared. *Different, but not touched by this change* means the source had other data when the
  draft was read; both times are shown. The figures come from the data in the two report files, so a page with code of its own may
  show others. Report files over 80 MB are not compared, and the dialog says so.
People whose rows are limited by row-level security see the changes, not the numbers.

**Approvals** (admins, **Settings → Approvals**, off by default). When on, a draft that can alter numbers needs a second person: the report owner or an
admin, other than whoever sent it. An owner who cannot publish has **Approve** on the page of the draft; an admin gets **Approve and publish**.
**Request changes** blocks the draft until a new version is sent; the sender and their AI assistant can read the reason. An approval ends when a new draft
arrives or another version is published. New reports, appearance changes and going back to a published version need one person. **History** shows who sent,
approved and published each version, and **View changes** the numbers they saw. Settings names the reports for which nobody else could approve. The setting
prevents mistakes; it does not stop an admin who turns it off.

**Share.** **Sharing** tab:
- **General access:** *Only people added*, or *Everyone at* your organization.
- **Add a person or group**, then a role: **Viewer** (reads), **Editor** (refreshes, schedules and
  uploads new periods), **Report owner** (also shares and renames). Only an admin publishes. An editor can send a new report as a draft, see below.
- **Copy report link** gives the address to send. It opens only for people with access.
- **Access until** grants access for a limited time (a consultant, an audit) and ends it automatically.
- **Recent access changes** lists each change and its author.
- **Access requests** from people who cannot open the report appear at the top of **Reports**: **Allow viewing** or **Decline**. With row-level
  security, add a rule for the person as well; without one they see no data.
Groups are recommended over individual people: a new team member then only needs to be added to the group.

**Schedule.** **Schedule** tab: **Daily**, **Weekly**, **Monthly** or **Specific dates**, and the run times (**+ Add a
time** for several a day), then **Save schedule**. With several runs a day on a report with Snapshots, choose whether every run is kept as a separate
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

**The company handbook.** **Catalog → Handbook** holds what people at your company know and the data does not say, so that every AI
connected to Dixi knows it too. Each entry holds one fact:

| Type | Example |
|---|---|
| Term | “Express” stores are shops smaller than 200 m². |
| Convention | The fiscal year starts on 1 April. |
| Exclusion | Training shops do not count in sales figures, unless the person asks for them. |
| Event | 3 to 4 November 2026: the tills were offline and most sales are missing. |
| Threshold | Shrinkage of a shop above 2 % of net sales is bad. |

- **Write:** anyone who can edit a report clicks **New entry** and saves a draft. **Approve:** an admin approves entries of the
  company; an owner of a department approves the entries of that department. An AI receives approved entries only. A changed entry
  is a new draft, and the approved text stays in use until the new one is approved.
- **Sent to AI:** **Always**, or only when the AI looks at one of the tables you select. Send exclusions always: an AI that reads
  only the sales table does not see an entry about the store list.
- **What AI receives** shows the exact text for a table. Entries sent always may take 4,000 characters together, and those of one table
  2,000. Beyond that Dixi refuses the approval and names the longest entry; nothing is shortened without your knowledge.
- Events are sent until 13 months after their last day. After that an AI finds them only when it searches those dates.
- **Retire** an entry that is no longer true. An entry nobody has checked for 12 months is marked **Check again**.
- People who only read reports do not see the handbook. AI assistants outside your company receive its text when a person connects
  them or copies a request into a chat, so do not enter personal data or unannounced plans.
- Formulas belong in **Catalog → Metrics**, where Dixi checks reports against them. The handbook informs the AI; it does not check
  whether a report follows an entry.

**Reference figures.** A certified definition can stay the same while its number changes: someone edits the model, or the source loads a
month again. Give each important metric a few numbers from closed books, and Dixi calculates them again every night. Open the metric in
**Catalog → Metrics → Reference figures → Add figure**:

- **Period:** a closed month, quarter or year, or any two days, e.g. for a 4-4-5 calendar. If the model has no date field, select **Value of a field**.
- **Scope** (optional): up to two conditions, e.g. Region is North. A total can match while two regions are wrong.
- **Figure:** the number as it stands in your closing file, with a point for decimals. Dixi shows its own number after you save, not before.
- **Allowed difference:** 0.1 % unless you change it. For a figure of 0, enter an amount.
- **Where it comes from:** required, e.g. “Finance closing file, Nov 2026”.

A good start is three figures: a recent month, the same month last year, and one region.

- **Who:** the people who certify the metric (an admin, or an owner of its department), if they see every row of its models. People who see
  part of the rows see only whether a figure matches. AI assistants read the status, never the figure.
- **When:** every night at 06:00 (an admin can change the time; choose one after the nightly load of your source), and right after someone
  changes the model or certifies a new version. A first difference at night is checked again after 30 minutes.
- **Does not match:** the metric shows it in the Catalog, and **Health** says how far off it is and what changed since the last match. The
  metric stays certified, nothing is blocked, and readers are not told. Fix the model or the formula, or **Replace** or **Remove** the figure with a reason.
- **No data for this period:** the source no longer has the rows. **Not checked:** the source did not answer; Health lists it after two nights.
- Metrics defined as a SQL expression cannot be checked this way. Matching figures do not prove that a metric is right in every region and period.

**Recommended practices**

- Set the correct period when you upload: readers select periods by date.
- Share with groups, set an end date for temporary access, and check **Activity** before deleting.
- When a refresh fails, the row shows the reason, including the name of any connection that needs a new sign-in.
