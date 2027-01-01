# Explore data

Answer a question about your data without SQL: drag fields, read the chart, and save it, share it or put it into a report.

**For** everyone who wants to look further than a finished report. **You need** a *model*: a table that somebody has prepared and shared with
you. If **Explore** says that no model is shared with you, ask an admin, or [create one](create-a-model.md) if you may. To practice, an admin clicks
**Load samples** in the Library; that adds the model *Harbor Lane sales*.

![Explore: the fields on the left, the shelves and the chart in the middle, Show Me on the right](img/explore.png)

## Make your first chart

1. Open **Explore** in the left menu. Select the model at the top left. Its fields are listed below: dimensions (text, dates) and measures (numbers).
2. Double-click a measure, e.g. *Revenue*, then a dimension, e.g. *Store*. On a tablet or phone, tap a field and choose where it goes.
3. Click another chart in **Show Me** on the right, if you prefer one. [Choose a chart](choose-a-chart.md) says which one fits which question.
4. Click **Save** (or press Ctrl+S) and enter a name.

**Or ask.** Enter a question in the box above the shelves, e.g. *revenue by month last 12 months* or *top 5 stores by revenue*, and press Enter. Dixi puts
the fields on the shelves, where you can change them.

## Build the view you need

- **Drag** a field to **Columns** or **Rows**. Drag it to **Color** to split by it.
- For a chart suggestion, select several fields with Ctrl-click, then select a chart in **Show Me**.
- **Filter:** drag a field to **Filters**. Choose values, Top N, or a relative date such as *Last 12 months*.
- **▾ on a field** changes the aggregation, the date level or the sort, or adds a quick calculation such as **Percent of total**.
- **The buttons above the chart:** **Swap** exchanges columns and rows, **↑ ↓** sort by the measure, **Labels** writes the values on the marks, **Totals**
  adds grand totals to a table. **Full screen** hides the menu and the top bar; **Show menu** brings them back.
- **Create calculated field** makes a new field: a group such as `IF [Net sales] >= 500 THEN "Large" ELSE "Small" END`, or a ratio such
  as `SUM([Gross profit]) / SUM([Net sales])`. See [calculated-fields.md](calculated-fields.md).
- **Create parameter** makes a slider for questions such as “what if prices rise by 5%?”. See
  [Parameters](calculated-fields.md#parameters-what-if).

## Look closer at a number

- **Click a bar or a cell** to keep only that value, exclude it, drill down, or view the underlying rows. **Explain…** shows why it differs from the
  previous one.
- **Several marks at once:** drag a frame around bars, points or cells, or Ctrl-click them. On a phone, tap a mark → **Select several marks**. The bar
  under the chart then offers **Keep only**, **Exclude**, **Group…** and **Compare**.
- **Compare** sets the selection against everything else in the view, or against a second selection. It shows which fields make the difference, with the
  share of each value in both groups.
- A selection that is not a block becomes a field named **Selection**, which the filter uses. Esc clears the selection.
- An empty view lists points that are unusual today: see [Worth a look](find-trends.md#worth-a-look).

## Check that the number is right

1. Click a mark and open the underlying rows. Do they belong to your question?
2. Read the filters. A relative date such as *This month* covers a month that is not over yet.
3. Compare one total with a number you already trust, such as last month in the closed books.
4. In a model with several tables of figures, read the note above the chart. It says when a table counts whole months only. See
   [Sales and targets in one model](create-a-model.md#sales-and-targets-in-one-model).

People who may read the connection itself can also open **Explore → Tables**, filter and total the source table, and click **Compare** to check a figure
group by group.

## Save and share an analysis

A saved view is an **analysis**. It opens on any device from the **Analyses** tab. **Analyses → ＋ New analysis** starts an empty one.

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

**Share a view without saving it:** **Share** copies a link. People see only the rows they are permitted to see.

## Take the chart with you

- **PNG** downloads the chart as an image, with its title, filters and legend, on white. In a dashboard (**View** mode) and in reports
  made from one, point at a chart and click **⤓** in its corner.
- **CSV** downloads the numbers.
- **Add to dashboard** puts the view on a dashboard, which shows live numbers. In **View** mode, click a chart to filter the others, or click **↓** to
  drill down.
- A dashboard can have [filters for its readers and several pages](build-reports.md#let-readers-choose-the-period-the-region).
- **Make a report of a dashboard:** save the dashboard in the Dashboard Builder, then click **Make report draft** (admins, and editors who own the models it uses). The report
  holds the numbers the charts need, so readers can filter and drill down too. An admin publishes it. To let an AI improve the draft first, see
  [Start from charts you made yourself](build-reports.md#start-from-charts-you-made-yourself).

## Common problems

| Problem | What to do |
|---|---|
| **Explore** shows no model | Nobody has shared one with you. Ask an admin, or the person who made it. |
| A field is missing | The owner of the model has hidden it, or it is in another model. Ask the owner; the name is in **Explore → Models**. |
| You see fewer rows than a colleague | Row-level security: you see only the rows you may see. Add filters only after you have checked this. |
| *Dixi is busy* | Too many queries run at the same time. Wait a minute, or use a shorter period. |
| Dixi asks for a filter | The view would read too many combinations. Filter on a period, or take a field off the shelves. |
| Your save is not applied | Somebody saved after you opened the analysis. Save yours as a copy, or open theirs. |

## Next

- Pick the right chart: [choose-a-chart.md](choose-a-chart.md)
- Trend, forecast, unusual values: [find-trends.md](find-trends.md)
- New fields, ratios, last year: [calculated-fields.md](calculated-fields.md)
- Make a report that others read: [build-reports.md](build-reports.md)
