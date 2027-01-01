# Choose a chart

Find the chart that answers your question, and learn how the less common ones read your fields.

**For** people who build charts in [Explore](explore-data.md) or on a dashboard, and for everyone who asks an AI for a report. **You need** to know your question:
the chart follows from it.

## Start from the question

| You want to show | Use |
|---|---|
| A number over time | Line; columns for a few periods |
| Which store, product or region is larger | Bars, sorted by the number |
| Parts of a whole | Bars with **Percent of total**; treemap or sunburst for many parts |
| What moved the total from last year to this year | Waterfall |
| Values against their targets | Bullet chart; gauge for one value |
| How many are left at each step | Conversion funnel |
| Which task runs when, and what is late | Timeline (Gantt) |
| How many customers come back | Cohort retention |
| How values spread, and which stand out | Box plot, histogram |
| Do two numbers move together | Scatter plot |
| Exact numbers to look up | Table |

## See every chart with an example

Open **Dashboard builder → ＋ Add chart → Chart gallery**. It shows the charts that reports and the Dashboard Builder draw, in groups by the question they answer.

![Chart gallery: groups on the left, one card for each chart](img/chart-library.png)

- Select a group, or enter what you want to show, e.g. *share by region* or *reasons of complaints*.
- Click a chart to see it large, with an example. The page says when to use it, when to choose another, how to read it, and the data it needs.
- Your AI knows the same charts. Ask for one by its name, e.g. *show the complaints as a Pareto*.
- **One chart per group** repeats a chart for each region, team or month. **Line with analysis** adds an average, a trend, a target range or an event.
- On the large chart you can try what readers of a report can do: hide a name in the legend, drag to zoom, turn a 3D chart.

![One chart: when to use it, when to choose another, how to read it, and the data it needs](img/chart-library-one.png)

![One chart per group: the same bars for five regions on one scale, with the average of each](img/chart-library-groups.png)

## Charts in Explore

Select the fields, then the chart in **Show Me**. The same charts are in the **Marks** list.

![A treemap of revenue: one color for each region, one tile for each store](img/explore-treemap.png)

| Chart | Use it for | How it reads your fields |
|---|---|---|
| **Treemap** | Shares of many values | Area = Size. Values of the Color field stay together. Values that are empty, zero or below zero are not drawn, and the chart says how many. |
| **Box plot** | How values spread, and which stand out | One box per value on Columns, one point per value on Detail (such as a day). The box is the middle half with the median; the whiskers reach the furthest values within 1.5 times its height. Points beyond them are orange. Above 200 points per box only those are drawn. |
| **Map** | Where values are | Needs number fields named latitude and longitude (or lat, lng) in the model. Points only, without a background map. For colored areas, use Filled map. |
| **Filled map** | Which areas are high or low | One field with the names of areas on Detail, one measure on Color. An admin [adds the areas](maintain-dixi.md#add-a-map) first. Several maps: select one under **Marks**. Values with no area on the map are listed below the chart with their numbers. A name that matches only without case or accents is colored and listed below the chart; when it could mean two areas, or two values mean one area, it is not colored. Areas without a value in this view are gray with a dashed line. When values are below zero, or the measure is a change, orange is below zero and blue above. |
| **Sunburst** | Parts of a whole on 2 or 3 levels | The outer group on Color, the details on Detail, a sum or a count on Size. The angle is the share. Slices below 1% of the total are drawn together as Other when there are several in one group. Averages, ratios, running totals and totals to date are refused, because they do not add up. Values below zero are refused too: use bars. |
| **Waterfall** | How the parts build a total, or what moved it from last year to this year | The parts on Columns, a sum or a count on Rows. With two measures on Rows it goes from the first to the second. [More](#waterfall) |
| **Conversion funnel** | How many are left at each step of a process | Either one field whose values are the steps, on Rows, and one measure on Columns, or two or more measures without a field, such as visits, orders and paid orders. Each step shows its share of the step before and of the first step. Below the chart: where the most are lost. The steps stand from large to small, in the order set in the model, or in the order of the measures. |
| **Bullet chart** | Values against their targets, many at once | The names on Rows, two measures on Columns: the value, then its target. For one target for all, add **Target line** instead of the second measure. The solid bar is the value, the pale band and the upright line are the target. |
| **Gauge** | One value against its target, or a few | A measure, and its target as a second measure or as **Target line**. A field on Rows gives one dial for each of its values, at most 24. A percentage needs no target: the full dial is 100%. For more than a few values, a bullet chart is easier to compare. |
| **Funnel plot** | Comparing a rate, such as returned orders, between stores of different size | The part on Rows, the whole on Columns, the stores on Detail. [More](find-trends.md#funnel-plot). Not the **Conversion funnel**, which shows the steps of a process. |
| **Cohort retention** | How many customers come back after their first order | A date on Rows, who on Detail, such as a customer ID, and at most one measure. [More](#cohort-retention) |
| **Timeline (Gantt)** | Which task runs when | The task on Rows; on Columns its start date, then its end date. A field on Color, such as the team. A percentage on Label shows how much is done. [More](#timeline) |
| **Dual axis** | Two measures of different size, such as sales and orders | Two measures on Rows: columns on the left axis, a line on the right axis (points when Columns is not a date). Both axes have zero at the same height. Average and target lines belong to the left axis. |

### Waterfall

![A waterfall: revenue of last year, what each store added, revenue of this year](img/explore-waterfall.png)

It shows what moved a total from last year to this year. Ask for two periods, for example *revenue by store this year vs last year*, and click **Waterfall** in
**Show Me**. Without Ask: add a date filter, select **Compare with → Same period last year** in the menu (▾) of the measure, then click **Waterfall**. The
first bar is last year, the last bar this year, and each bar between them is what one region, store or product added or took away.

- Only sums and counts work: averages, ratios and distinct counts do not add up to a total, and Dixi refuses them.
- When there are more bars than fit, the smallest ones are drawn together as Other. The total stays complete. Periods are never put together.
- When all changes are small next to the totals, the axis does not start at 0. The two totals then have a cut in the bar, and a note says so.

### Cohort retention

It shows who comes back. Click **Cohort retention** in **Show Me** and say who comes back (e.g. *Customer ID*), which date, and the
period. Or ask: *customer retention by month*. Everyone is grouped by the period of their first order. The columns show how many of the
group order again 1, 2, 3… periods later. Click **Cohort ▾** next to the title for percent or numbers, a table or curves, and the period.

![Customers by the month of their first order, and the share that orders again in each later month](img/explore-cohort.png)

- **Weighted average**, the first row, counts every customer once: large groups weigh more. Only finished periods are in it. A cell with * is not
  finished yet.
- **A filter on the date chooses which groups are shown.** It never changes when somebody was new. Every other filter chooses orders: with
  *Channel = Online* a group is everybody whose first **online** order was in that period.
- Exception: when the owner of the model requires a filter on this date, only the filtered days are read. Somebody who ordered before
  them then counts as new.
- **The first groups are too large.** Whoever was a customer before the data starts has their first order *in the data* there. A note below the table names that period.
- Row-level security comes first: a person limited to one region sees first orders in that region.
- **What to follow** can also be a measure, such as revenue: how much of the first month's revenue a group still brings. Averages and
  distinct counts show no average row, because they do not add up over groups.
- 0 means that nobody came back. An empty cell lies in the future.
- At most 60 groups are shown, the latest ones. **CSV** holds one line for each group and period.
- In a report the calculation runs on the data in the file, which then holds one row for each customer, period and other field of the dashboard.
  With many customers the file becomes large. The IDs are in the file too: for a report that goes to many people, check that they may see them.

### Big number with a comparison

Drop one or more measures on **Label**, add a date filter, and click **Big number ▾** next to the title:

- **Compare with** the same period last year or the previous period. The change is a percentage; for a percentage such as a margin it is in points.
- A period that is not over is compared with the same number of days, so a month that has just begun does not look like a fall.
- **Trend line** draws the course of the number below it. The last piece is dashed while its month or day is not over.
- **Lower is better** turns the colors around, for costs or returns.

### Timeline

- Select the task, the start date and the end date, then click **Timeline** in **Show Me**. The first date on Columns is the start.
- The order is by start date, unless you sort the field on Rows. The dashed line is today.
- A task with several rows runs from its first start to its last end. No percentage is shown then, because parts of a task do not add up to one.
- A task without an end date is one day long. A task without a start date, or that ends before it starts, is not drawn; a note says how many.
- The percentage needs a number field whose format is percent. The owner of the model sets it.

### Dual axis

The point where the line crosses the columns has no meaning: it depends on the two scales. To compare two numbers, use two charts, or divide one by
the other in a [calculated field](calculated-fields.md).

## Check that people will read it right

- Cover the title. Can a colleague say what the chart shows? If not, change the title or the chart.
- Do the parts add up? Averages, ratios and distinct counts do not, so do not show them as shares of a whole.
- Is the last period over? A month that has just begun looks like a fall.
- More than about seven colors are hard to tell apart. Use one color and sort, or [one chart per group](#see-every-chart-with-an-example).

## Common problems

| Problem | What to do |
|---|---|
| A chart in **Show Me** is gray | It needs other fields. Hold the mouse over it to see which. |
| Dixi refuses a waterfall or a sunburst | The measure does not add up (an average, a ratio, a distinct count). Use bars. |
| The map is empty | A map with points needs latitude and longitude; a filled map needs areas that an admin adds under [Settings → Maps](maintain-dixi.md#add-a-map). |
| Months or sizes stand in the wrong order | The owner of the model sets the order once: [Order and colors](create-a-model.md#order-and-colors-of-values). |

## Next

- Trend line, forecast, control limits, funnel plot: [find-trends.md](find-trends.md)
- Put the chart into a report: [build-reports.md](build-reports.md)
