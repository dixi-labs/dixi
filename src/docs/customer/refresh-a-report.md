# Refresh a report

Bring new numbers into a report, by hand or for a day in the past, and keep the versions you need.

**For** editors and owners of the report. **You need** to know how the report gets its data: a report connected to a source reads it again; a report that was
uploaded as a file needs a new file. To refresh on fixed days, see [schedule-a-report.md](schedule-a-report.md).

## Refresh a report connected to a data source

Choose **⋯ → Refresh data**, or **Overview → Refresh…**:

![The Overview tab: Refresh, Snapshots, and the period that is published](img/panel-overview.png)

- **Latest data** reads all data available to date and replaces today's version.
- **One past date** (reports with Snapshots only) requires the **last** day the data should cover; the first day is determined by the report (for example the
  1st of that month). Dixi shows the dates each query will read and the period it replaces before the refresh runs.
  Only the report owner can replace a past period, and a reason is required. The replaced version is kept for 30 days under
  **Periods → Replaced versions**, with **Restore**.
- **Multiple past dates** (reports with Snapshots only) refreshes every day between two dates, one at a time. Use it to build the history of a new report, or
  after a correction at the source. Dixi shows the number of runs, the estimated duration and the dates skipped. Progress and
  **Stop** are in **Overview**.
- A source that holds only the current state (stock on hand, a Google Sheet) cannot be refreshed for a past date.

## Upload a new period

For a report that was uploaded as a file:

1. Choose **⋯ → Upload new version**, or **Overview → Update this report**.
2. Select the `.html` file.
3. Set the **Data period**. For a monthly report, this is the first day of the month. Readers select periods by this date.
4. Click **Upload**. Select **Overwrite existing period** only to replace a period that is already published.

## Keep earlier versions: Snapshots

By default a report keeps only its **latest** data: each refresh or upload replaces the previous one, and its link has no
date in it. The report owner can turn on **Overview → Snapshots** to keep a version of each period, which readers then pick by date:

- One version per day: a second refresh of the same day replaces the first.
- One version per run, when the schedule has several times a day and **every run** is kept (Schedule tab). For a report uploaded as a
  file, enter a **Time** with the date.
- Turning Snapshots off deletes nothing. Earlier versions stay in **Overview** until you delete them. An old link that names a date no longer kept opens
  the latest data.

**Lock** marks a version as final, for numbers that have been reported: it cannot be refreshed, replaced or removed until the owner unlocks it. **Periods**
lists the published periods, with **Open** and **Delete** for each.

## Compare the runs

**Key figures by run** (when the report writes a log) shows the main figures of every run side by side, with the change
from the same run on the previous day, and a .csv download.

## Change the calculation

A refresh runs the same queries again. To change them, send a new version:

- with an AI: **Library → ＋ Add → Build with AI → Change a report**, see [build-reports.md](build-reports.md#6-change-a-report-that-is-in-use);
- as a package: **Update report package → Upload new package**, check the preview, then **Publish**;
- from git: see [git.md](git.md).

**History** keeps every version. **Use this version** goes back to one that was published before. A version that never was opens as a draft instead.

## Check that the numbers are new

The line at the top of the report shows the days covered by the numbers and the time they were read. **To date** means the month
(or week, or day) was not yet complete. The badge in the list follows the last day available in the source, not the day of the refresh. So a report that was
refreshed today can still show yesterday.

## Common problems

| Problem | What to do |
|---|---|
| “The last refresh failed” | People who can edit the report see the reason, including the name of a connection that needs a new sign-in. Readers keep the last good numbers. |
| The refresh worked, but the date did not move | The source has no newer day yet. Refresh after its nightly load. |
| **One past date** is missing | Turn on **Snapshots** first. |
| A past date cannot be chosen | The source holds only the current state, such as stock on hand or a Google Sheet. |
| A period cannot be replaced | It is locked, or you are not the report owner. |

## Next

- Refresh every morning: [schedule-a-report.md](schedule-a-report.md)
- Show the report to more people: [share-a-report.md](share-a-report.md)
