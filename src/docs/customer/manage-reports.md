# Manage reports

Keep a list of reports tidy: names, topics and owners, who still reads what, and what to delete.

**For** editors, report owners and admins.

## Open the management panel

Choose **⋯ → Manage**, or click the row beside the name. The name itself opens the report. Tabs: **Overview · Sharing · Schedule ·
Data · Activity · History**.

| Tab | What you do there | Guide |
|---|---|---|
| **Overview** | Refresh, upload, snapshots, periods | [refresh-a-report.md](refresh-a-report.md) |
| **Sharing** | People, groups, roles, row-level security | [share-a-report.md](share-a-report.md) |
| **Schedule** | Refresh times, email, alerts | [schedule-a-report.md](schedule-a-report.md) |
| **Data** | Metrics, filters and sources of the report, download as Excel | [metrics-catalog.md](metrics-catalog.md) |
| **Activity** | Views and recent refreshes | [See who reads it](#see-who-reads-it) |
| **History** | Every version, who sent, approved and published it | [publish-a-report.md](publish-a-report.md) |

## Set the type and the topic

Click **✎** next to the name in the management panel.

- **Topic** is a free label such as *Sales*: enter a new one or select one in use. Readers filter and group the list by it. Admins rename or remove a
  topic everywhere in **Settings → Topics**.
- **Type** is **Report** or **App**; only an admin can change it. Use **App** for something people use, such as a calculator or a game. The link, the
  code and the access stay the same. An uploaded app has no data as far as Dixi knows, so it shows no data age, never counts as outdated, and has no
  **Data** tab, no **Schedule** tab and no Excel download. An app that is connected to a data source keeps all of them.
- **Icon and color**, for an app: what its card shows in the Library. Without an icon it shows the first letter of its name.

## See who reads it

**Activity** shows the views in the last 30 days, the viewers, and the recent refreshes with their
results. For all reports together, admins open **Usage** in the menu. A report without views is a candidate for retirement: ask its owner, then delete it.

![The Activity tab: views in the last 30 days, the people who opened the report, and the latest refreshes](img/panel-activity.png)

## Verify a number

**Explore → Tables** lets editors filter, group and total a table, or the data inside
a report, without writing SQL, and **Compare** a figure with its source table, group by group. To compare a whole report with the one it replaces, use
**Overview → Compare with the old report**: see [move-a-report.md](move-a-report.md).

## Delete and restore

Admins delete a report in the **⋯** menu of its row: **Delete report…**. A deleted report is kept in **Trash** for 30 days and can be restored with its code and
sharing settings. After 30 days it is permanently deleted.

## Good habits

- Give every report **one owner** who answers questions about it.
- Share with groups, and set an end date for temporary access.
- Set the correct period when you upload: readers select periods by date.
- Check **Activity** before you delete.
- Write a rule that applies to many reports into the [handbook](handbook.md), not into each report.

## Common problems

| Problem | What to do |
|---|---|
| You cannot change a name | Only the report owner and the admins can. |
| **Delete report…** is missing | Only admins delete. |
| A deleted report is needed again | An admin restores it from **Trash** within 30 days, with its code and sharing settings. |

## Next

- What each role may do: [who-can-do-what.md](who-can-do-what.md)
- One definition of each number: [metrics-catalog.md](metrics-catalog.md)
