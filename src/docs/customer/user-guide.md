# Dixi user guide

This guide has three parts: **reading** reports, for everyone; **exploring data** and building charts; and **managing** reports, for
editors and report owners. Your Dixi administrator provides the address, for example
`https://dixi.example.com`, and the sign-in method.

---

## Part 1: Reading reports

The list of reports, filters, printing, Excel and what to do when a report is missing or empty have their own page:
[read-reports.md](read-reports.md).

---

## Part 2: Exploring data and building charts

**Explore** (left menu, Data) opens on the models shared with you.

![Explore: the fields on the left, the shelves and the chart in the middle, Show Me on the right](img/explore.png)

- Select the model at the top left. Its fields are listed on the left: dimensions (text, dates) and measures (numbers).
- **Double-click** a field, or **drag** it to Columns or Rows. Drag a field to **Color** to split by it.
  On a tablet or phone, **tap** a field and choose where it goes.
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
- **The buttons above the chart:** **Swap** exchanges columns and rows, **↑ ↓** sort by the measure, **Labels** writes the values on the marks, **Totals**
  adds grand totals to a table. **Full screen** hides the menu and the top bar; **Show menu** brings them back.
- **▾ on a field** changes the aggregation, the date level, the sort, or adds a quick table calculation.
- **Create parameter** makes a slider for questions such as "what if prices rise by 5%?". See *Parameters: what if* in `calculated-fields.md`.
- **Create calculated field** makes a new field: a group such as `IF [Net sales] >= 500 THEN "Large" ELSE "Small" END`, or a measure such
  as `SUM([Gross profit]) / SUM([Net sales])`. See [calculated-fields.md](calculated-fields.md).
- **Save** (or Ctrl+S) keeps your views under a name, as an **analysis**. It opens on any device from the **Analyses** tab. See below.
- **Share** copies a link to a view you have not saved, or shares a saved analysis. People see only the rows they are permitted to see.
- **Add to dashboard** puts the view on a dashboard. The dashboard shows live numbers. In **View** mode, click a chart to
  filter the others, or click **↓** to drill down.
- **Create a report from a dashboard:** Dashboard Builder → **Versions** → **Make report draft** (admins and editors who own the models it uses). The report embeds the
  numbers the charts need, so readers can also filter and drill down. Check the preview; an admin then clicks **Publish** in the Library. The dialog
  shows when the report will refresh; change the time or turn it off there. To change the draft first, click **Continue with AI**: see
  *Start from charts you made yourself* in [build-reports.md](build-reports.md).

You see only the models, fields and rows the model owner shared with you. Contact the model owner if an item is missing.

### Sales and targets side by side

A model can hold up to four tables of figures, for example sales, targets and stock. Each table is totaled on its own and then
joined on the fields they share, such as store and month. In the field list, the measures stand under the name of their table.

- Use measures of several tables in one view, or in one formula: `SUM([Net sales]) / SUM([Targets · Target])`.
- A store with a target and no sales is shown. Its sales are **empty**, not 0. **A count is 0**, alone and in a formula:
  `IF COUNT([Net sales]) = 0 THEN 1 ELSE 0 END` finds the stores without sales.
- **Split and filter by shared fields only.** If a table does not have a field, for example targets without a channel, Dixi says so
  instead of showing a figure that ignores it.
- **A table with one value per month** cannot be split by day or week, or filtered to part of a month. The current month counts in
  full, and a note above the chart says so. This also holds when the monthly table is the main table.
- **Compare with last year or the previous period:** monthly figures are compared by whole months, the current one included. A formula over
  daily and monthly tables, such as sales / target, is compared only for months that are over; the current month stays empty and a note says so.
  Without a date on Columns or Rows, filter on months that are over. **Explain** compares whole periods in both cases.
- One total reads one table: `SUM([Net sales]) - SUM([Target])` works, `SUM([Net sales] - [Target])` does not.
- A total of a shared field, such as `COUNTD([Store ID])` in `SUM([Target]) / COUNTD([Store ID])`, reads the main table: stores without
  sales are not counted. A note above the chart names the table.
- **Up to 20,000 combinations** of the fields are read per table. With more, Dixi asks for a filter instead of showing a part.
- **Number of rows** counts the main table; it cannot be split by a field that only another table has. **View data** shows the rows of one table at a time; choose it at the top.
- **Not available:** a report made from a dashboard reads the main table only. Worth a look checks the main table only.

**To add a table to a model:** Explore → **Models** → **Edit** → **More fact tables** → **＋ Add a fact table**. Match its columns to the
fields of the model, then click **Check the matches**. Dixi compares the values at the source, detects whether the dates are daily,
monthly or coarser, and shows values that do not exist in the model.
**Weeks run from Monday to Sunday.** If all dates of a table are, for example, Sundays, Dixi cannot know whether they end a week or start one. It counts
each for the week it falls in and shows a warning. If your weeks start on Sunday, use a SELECT that moves the date to the next Monday.

### Treemap, sunburst, maps, funnel plot and other charts

![A treemap of revenue: one color for each region, one tile for each store](img/explore-treemap.png)

Select the fields, then the chart in **Show Me**. The same charts are in the **Marks** list.

| Chart | Use it for | How it reads your fields |
|---|---|---|
| **Treemap** | Shares of many values | Area = Size. Values of the Color field stay together. Values that are empty, zero or below zero are not drawn, and the chart says how many. |
| **Box plot** | How values spread, and which stand out | One box per value on Columns, one point per value on Detail (such as a day). The box is the middle half with the median; the whiskers reach the furthest values within 1.5 times its height. Points beyond them are orange. Above 200 points per box only those are drawn. |
| **Map** | Where values are | Needs number fields named latitude and longitude (or lat, lng) in the model. Points only, without a background map. For colored areas, use Filled map. |
| **Filled map** | Which areas are high or low | One field with the names of areas on Detail, one measure on Color. An admin adds the areas first (see below). Several maps: select one under **Marks**. Values with no area on the map are listed below the chart with their numbers. A name that matches only without case or accents is colored and listed below the chart; when it could mean two areas, or two values mean one area, it is not colored. Areas without a value in this view are gray with a dashed line. When values are below zero, or the measure is a change, orange is below zero and blue above. |
| **Sunburst** | Parts of a whole on 2 or 3 levels | The outer group on Color, the details on Detail, a sum or a count on Size. The angle is the share. Slices below 1% of the total are drawn together as Other when there are several in one group. Averages, ratios, running totals and totals to date are refused, because they do not add up. Values below zero are refused too: use bars. |
| **Waterfall** | How the parts build a total, or what moved it from last year to this year | The parts on Columns, a sum or a count on Rows. With two measures on Rows it goes from the first to the second. See below. |
| **Conversion funnel** | How many are left at each step of a process | Either one field whose values are the steps, on Rows, and one measure on Columns, or two or more measures without a field, such as visits, orders and paid orders. Each step shows its share of the step before and of the first step. Below the chart: where the most are lost. The steps stand from large to small, in the order set in the model, or in the order of the measures. |
| **Bullet chart** | Values against their targets, many at once | The names on Rows, two measures on Columns: the value, then its target. For one target for all, add **Target line** instead of the second measure. The solid bar is the value, the pale band and the upright line are the target. |
| **Gauge** | One value against its target, or a few | A measure, and its target as a second measure or as **Target line**. A field on Rows gives one dial for each of its values, at most 24. A percentage needs no target: the full dial is 100%. For more than a few values, a bullet chart is easier to compare. |
| **Funnel plot** | Comparing a rate, such as returned orders, between stores of different size | The part on Rows, the whole on Columns, the stores on Detail. See below. Not the **Conversion funnel**, which shows the steps of a process. |
| **Cohort retention** | How many customers come back after their first order | A date on Rows, who on Detail, such as a customer ID, and at most one measure. See below. |
| **Dual axis** | Two measures of different size, such as sales and orders | Two measures on Rows: columns on the left axis, a line on the right axis (points when Columns is not a date). Both axes have zero at the same height. Average and target lines belong to the left axis. |

![A waterfall: revenue of last year, what each store added, revenue of this year](img/explore-waterfall.png)

**Waterfall: from last year to this year.** Ask for two periods, for example *revenue by store this year vs last year*, and click **Waterfall** in
**Show Me**. Without Ask: add a date filter, select **Compare with → Same period last year** in the menu (▾) of the measure, then click **Waterfall**. The first bar is last year, the last bar this year, and each bar between them is
what one region, store or product added or took away.

- Only sums and counts work: averages, ratios and distinct counts do not add up to a total, and Dixi refuses them.
- When there are more bars than fit, the smallest ones are drawn together as Other. The total stays complete. Periods are never put together.
- When all changes are small next to the totals, the axis does not start at 0. The two totals then have a cut in the bar, and a note says so.

**Cohort retention: who comes back.** Click **Cohort retention** in **Show Me** and say who comes back (e.g. *Customer ID*), which date, and the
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

On a dual axis, the point where the line crosses the columns has no meaning: it depends on the two scales.

**Funnel plot.** A small store can have a high rate by chance; a large one hardly can. The two curves show how far from the overall rate a
store of each size gets by chance alone: 95% of stores stay inside the dashed curve and 99.8% inside the solid one. Stores outside have a
name, a square (outside 95%) or a diamond (outside 99.8%). Look at the diamonds first: with 40 stores, about two are outside 95% without any
reason. The limits are exact binomial limits, so they also hold for small stores. Both fields must be counts, and the part cannot be larger
than the whole; otherwise Dixi says which value is wrong. A store where one of the two is empty is left out and counted below the chart:
empty is not 0.

**Control limits.** On a line, double-click **Control limits** under **Analytics**, or drag it onto the chart (on a tablet or phone, tap it). They show whether a number
moves more than it usually does:

- The middle line is the mean. The limits are the mean plus and minus 2.66 times the average difference between neighboring points
  (an individuals chart).
- A red diamond is a point outside the limits. Orange squares are 8 or more points in a row on the same side of the mean.
- The current period, such as this month, and later ones are drawn pale and left out. So is every period that a date filter cuts, such as a
  quarter when the filter keeps only one of its months. When you select days from a list, a month counts as cut unless all its days are selected.
- Periods without a value are skipped, not counted as 0, and the line below the chart says how many.
- The periods must be in the order of time. Running totals, totals to date and moving averages are refused: each point holds the ones before it.
- A lower limit below zero is shown as calculated, also when the number itself cannot be negative.
- You need one line with at least 10 points, on a date, a number, or a field with an order in the model.

![Orders by month with control limits: no month is outside the usual range](img/explore-control-limits.png)

**Trend line.** Double-click **Trend line** under **Analytics**, or drag it onto a line, columns or a scatter plot. Below the chart Dixi
writes what the line says, for example *Trend: +$1.1K per month. 95% confidence range: +$1.0K to +$1.3K. R² 0.90, p < 0.001, 35 points.*
![Revenue by month with a trend line, its 95% band and the sentence below the chart](img/explore-trend.png)

Click **Trend ▾** next to the title for the options:

- **Straight line:** the same amount in every period (least squares). **Constant growth, in %:** the same percentage in every period, fitted on a
  logarithmic scale. All values must be above 0.
- **95% confidence band:** where the line itself can lie. It is not a range for single points and not a forecast.
- **One line for each color:** with several colors, each has a line of its own; without it, there is one line through all of them.

How to read it:

- **95% confidence range** of the slope. If it includes 0, the points show no clear direction, however steep the line looks.
- **R²** is the part of the movement the line explains, from 0 to 1. **p** is how often points without any trend would give a slope this steep.
- **Correlation** (scatter plot) runs from -1 to 1. Two numbers that move together do not prove that one causes the other: both can follow
  the size of the store, or the season.
- *Neighboring points move together* means that the points do not vary independently, as with a season. The real range is then wider than the one shown.
- Periods that are not over yet, or that a date filter cuts, are drawn but not used in the calculation. Dixi says how many.
- Months are placed by their real position in time, so a month without data does not bend the line.
- A trend line needs at least 3 points that follow each other: a date, a number, or a field with an order in the model. Otherwise Dixi says why not.

**Forecast.** Double-click **Forecast** under **Analytics**, or drag it onto a line or columns by date. Dixi continues the line with dashes, draws the range the
values can lie in, and writes below the chart what to expect and how good the method was, for example *Forecast for Dec 2026 to May 2027, in total: $287.4K
(80% range: $230.3K to $344.4K). Tested on the last 11 periods, it was off by 8.7% on average. Repeating the year before would have been off by 32%.*

![Revenue by month with a forecast of six months and its 80% range](img/explore-forecast.png)

- **Forecast ▾** next to the title: how many periods (3, 6 or 12 months; for other levels in their own steps) and an 80% or 95% range. Of ten values, about eight fall into an
  80% range, and two do not.
- **The test:** Dixi hides the last periods, forecasts them from the ones before, and compares. If simply repeating the year before (by day: the week before) is as good,
  Dixi uses that and says so. Read this line first: a forecast that was off by 30% is a rough idea, not a plan.
- **The total** of several periods has a range of its own. It is not the sum of the single ranges.
- **The period that is not over yet** is the first one forecast. What it holds so far is drawn, but not used.
- **How much past it needs:** 56 days, 104 weeks, 24 months, 8 quarters or 6 years, complete and without gaps. If enough periods follow a gap, Dixi uses only those and says so. The line must not be split by a color, sorted by value, or be a
  running total or a comparison. Otherwise Dixi says why there is no forecast.
- **What it does not know:** promotions, price changes, new stores, and holidays that move between months, such as Lunar New Year. By day, it knows the days of the week, but not the
  seasons of the year.
- A forecast is not data: it is not in the CSV file, in totals or in filters. In a report it is worked out again after each refresh.
- The method is exponential smoothing with a fading trend and a season (Holt-Winters), as in most tools for analysis. It runs in the page; no data is sent anywhere.

**Maps** (admins): **Settings → Maps → Add a map**. Dixi has no borders of its own. Upload a GeoJSON file with the areas your data uses, such as
sales regions, provinces or store zones, and select the property that holds their names. The names must match the values in your data;
case and accents do not matter. Check the drawing, enter a name and click **Save**.

- The file must hold areas (Polygon or MultiPolygon) with longitude and latitude (WGS 84), up to 10 MB and 2,000 areas. Dixi keeps
  20,000 points and only the names; other properties are not stored.
- Everyone who can explore data sees the names of all areas, so a map file must not hold confidential names. The values are restricted: a person
  limited to some rows sees only their own values.
- A report made from a dashboard contains the map. With row-level security, each person's file names only the areas they have rows of; the
  other areas are drawn without a name. After you change a map, create a new report draft.

### Order and colors of values, and durations

The model owner sets these once, under **Explore → Models → Edit → Fields**. Every chart, table, filter list and report made from a
dashboard then uses them.

![The dialog for the values of Region: drag to order them, click a square for a color](img/values-order.png)

- **Order:** click **Order and colors…** next to a text field and drag the values into order, for example S, M, L, XL. On a phone or with the
  keyboard, use **↑** and **↓**. Values that are not in the list follow it, A to Z. In Explore, **▾ on the field → Sort** shows **Model
  order**; A → Z and sorting by a measure are still there for one view. **Use A → Z** removes the order.
- **Colors:** in the same dialog, click the square next to a value and select a color, or enter one such as `#1f9d63`. The value then has this
  color wherever a chart is colored by the field, and no other value takes it by default. A color that is hard to see on a light or a
  dark page is drawn in the nearest shade that is not; the dialog shows which one. Bars that are not split by color keep one color.
- **Duration:** for a number that holds seconds, minutes or hours, select **Duration** under **Format**. Dixi writes `0:04:35` (hours,
  minutes, seconds) up to one hour, `5:30` up to one day and `2 d 4 h` from there. Files you download keep the plain number.
- Click **Done**, then **Save model**. Reports made earlier from a dashboard need a new report draft.
- **Row-level security:** a person limited to some rows sees the order and colors of the values in those rows only. Other names are not
  sent to the browser.

### Which check when

| Question | Use |
|---|---|
| Anything unusual in this model today? | **Worth a look**, below |
| Does one line move more than it usually does? | **Control limits** |
| Does a number rise or fall over time, and how sure is that? | **Trend line** |
| Where will this number be in the next months? | **Forecast** |
| Do two numbers move together, such as discount and revenue per store? | **Trend line** on a scatter plot |
| Which stores have an unusual rate, given their size? | **Funnel plot** |
| Tell me when a number crosses a limit | **Alerts** on the report |
| Is something wrong with the data of a report after a refresh? | **Check figures** on the report |
| Does this metric agree with the closed books? | **Reference figures** in the Catalog |
| Does a rebuilt report show the numbers of the old one? | **Compare with the old report** on the report |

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

### Which chart to use

Open **Content → Chart gallery**. It shows the charts that reports and the Dashboard Builder draw, in groups by the question they answer.

![Chart gallery: groups on the left, one card for each chart](img/chart-library.png)

- Select a group, or enter what you want to show, e.g. *share by region* or *reasons of complaints*.
- Click a chart to see it large, with an example. The page says when to use it, when to choose another, how to read it, and the data it needs.
- Your AI knows the same charts. Ask for one by its name, e.g. *show the complaints as a Pareto*.
- **One chart per group** repeats a chart for each region, team or month. **Line with analysis** adds an average, a trend, a target range or an event.
- On the large chart you can try what readers of a report can do: hide a name in the legend, drag to zoom, turn a 3D chart.

![One chart: when to use it, when to choose another, how to read it, and the data it needs](img/chart-library-one.png)

![One chart per group: the same bars for five regions on one scale, with the average of each](img/chart-library-groups.png)

### Saved analyses

- **Analyses → ＋ New analysis** starts an empty one.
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

## Part 3: Managing reports (editors and owners)

### Open the management panel

Choose **⋯ → Manage**, or click the row beside the name. The name itself opens the report. Tabs: **Overview · Sharing · Schedule ·
Data · Activity · History**.

### Set the type and the topic

Click **✎** next to the name in the management panel.
- **Topic** is a free label such as *Sales*: enter a new one or select one in use. Readers filter and group the list by it. Admins rename or remove a
  topic everywhere in **Settings → Topics**.
- **Type** is **Report** or **App**; only an admin can change it. Use **App** for something people use, such as a calculator or a game. The link, the
  code and the access stay the same. An uploaded app has no data as far as Dixi knows, so it shows no data age, never counts as outdated, and has no
  **Data** tab, no **Schedule** tab and no Excel download. An app that is connected to a data source keeps all of them.
- **Icon and color**, for an app: what its card shows in the Library. Without an icon it shows the first letter of its name.

### Add an app

An app is a page that people use: a calculator, a checklist, a game for a training day. There are two ways to add one.

![The tab Apps of the Library: each app is a card with an icon, a name and a topic](img/library-apps.png)

**Let an AI write it.** For everyone who may build reports. Open **Library → Build with AI**, choose **New app**, enter a name and say what people
should do with it. Paste the brief into your AI chat and its answer into Dixi. An AI that is connected to Dixi needs only the request. The app is a draft, like a new
report: try it, then an admin publishes it. To change it later, use **Build with AI → Change a report**. Every version is kept in **History**.

**Upload a finished page.** For admins, when you already have the `.html` file.

1. Open **Library** and click **+ Add → App**.
2. Enter a code and a name, and select the file. There is no data period to enter.
3. Only you and the other admins see it now. **⋯ → Manage → Sharing** gives access to others, as for a report.

To replace the file later: **⋯ → Upload new version**.

**What an app may be.** Choose the first line that fits:

| The app needs | How to add it |
|---|---|
| Nothing from outside: a calculator, a checklist, a game | One `.html` file with its scripts, styles and pictures inside. An app written with React or Vue works when it is built into one file |
| Your data, refreshed and with row-level security | A package: `spec.json`, the SQL and one page. At most 30 files, 5 MB per file and 25 MB in total. Ask a connected AI to build it |
| Its own sign-in, its own server, or several people changing the same records | Run it somewhere else. In Dixi, add a small app with a button that opens it |

**An app does not save what people enter.** After a reload it starts again. To keep entries, let the app open a form of **Data entry**. Dixi stores the
answers in a table, and an app or a report can read that table with a query.

**An app cannot contact other addresses.** Dixi blocks scripts, fonts, pictures and requests from elsewhere, so what people type into an app is not sent
away unnoticed. If a page needs another address, Dixi says so after the upload and in **Publish**. The best answer is to put everything into the file.
When that is not possible, an admin enters the address under **⋯ → Manage → ✎ → Allowed addresses**, for example `https://api.example.com`.
Allow only addresses you trust: the app can send there what people type. A link or a button in the app can still open another page.

**Before you share an app**, check that:

- no real figures are typed into the page: use a query, or a box people fill in;
- no password, key or token is in the file: everyone who opens the app can read it;
- it works on a phone and with the keyboard;
- one person is its **Owner** in **Sharing** and answers questions about it.

**Figures in an app.** When an app declares no data source, **Publish** says so: Dixi does not refresh or check a figure that is written in the page. If
an app needs real figures, ask a connected AI to build it with a query. It then has a schedule and shows how old its data is, like a report.

An app sent as a package can bring its type, icon and color. What an admin or editor chose with **✎** stays, unless a new version changes that setting.

### Publish a new period (report uploaded as a file)

**Overview → Update this report** (or **⋯ → Upload new
version**): choose the `.html` file, set the **Data period** (for a monthly report, the first day of the month),
then click **Upload**. Select **Overwrite existing period** only to replace a period that is already published.

### Snapshots

By default a report keeps only its **latest** data: each refresh or upload replaces the previous one, and its link has no
date in it. The report owner can turn on **Overview → Snapshots** to keep a version of each period, which readers then pick by date:

- One version per day: a second refresh of the same day replaces the first.
- One version per run, when the schedule has several times a day and **every run** is kept (Schedule tab). For a report uploaded as a
  file, enter a **Time** with the date.
- Turning Snapshots off deletes nothing. Earlier versions stay in **Overview** until you delete them. An old link that names a date no longer kept opens
  the latest data.

### Refresh a report connected to a data source

**⋯ → Refresh data**, or **Overview → Refresh…**:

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
Teams that keep their reports in git send packages from a command line or CI; see [git.md](git.md).

### New reports from editors

Anyone who can edit at least one report can build a new one with **Build with AI**, a connected AI, git or **Make report draft**.

- **What it may contain:** SQL that only reads, and a page. Code that runs on the server is refused. It reads only connections the person may use.
- **Who sees the draft:** the sender and the admins, under **Library → Drafts**. The sender can send a corrected version with the same code, let an AI
  continue the draft (**Continue with AI**), refresh it or discard it. A code that is used by another draft, or was used by another report before, is refused.
- **Admins** see who sent it, the reason, the connections and the SQL of each query, then publish or discard it. With `DIXI_SMTP_*` set, the
  admins receive an email when the draft is ready, and the sender when it is published.
- **After publishing** the sender is the report owner and shares it.

### Before you publish

The Publish dialog and the page of the draft show, in this order:

- **Why:** the words of the sender, who may be an AI assistant.
- **What changed.** *Check carefully* lists what can alter numbers: formulas, SQL, filters, connections, dates, row-level security, number format,
  page code. *Appearance only* lists titles, texts, order, size and chart types.
- **Numbers:** every metric in the published version and in the draft, for the latest complete period and the period that differs most, with the item that
  moved most. Only dates that both versions have are compared. *Different, but not touched by this change* means the source had other data when the
  draft was read; both times are shown. The figures come from the data in the two report files, so a page with code of its own may
  show others. Report files over 80 MB are not compared, and the dialog says so.
People whose rows are limited by row-level security see the changes, not the numbers.

![The Publish dialog: why, what changed, and the published numbers next to those of the draft](img/publish-changes.png)

### Approvals

For admins, under **Settings → Approvals**, off by default. When on, a draft that can alter numbers needs a second person: the report owner or an
admin, other than whoever sent it. An owner who cannot publish has **Approve** on the page of the draft; an admin gets **Approve and publish**.
**Request changes** blocks the draft until a new version is sent; the sender and their AI assistant can read the reason. An approval ends when a new draft
arrives or another version is published. New reports, appearance changes and going back to a published version need one person. **History** shows who sent,
approved and published each version, and **View changes** the numbers they saw. Settings names the reports for which nobody else could approve. The setting
prevents mistakes; it does not stop an admin who turns it off.

### Share

In the **Sharing** tab:
- **General access:** *Only people added*, or *Everyone at* your organization.
- **Add a person or group**, then a role: **Viewer** (reads), **Editor** (refreshes, schedules and
  uploads new periods), **Report owner** (also shares and renames). Only an admin publishes. An editor can send a new report as a draft, see **New reports from editors** above.
- **Copy report link** gives the address to send. It opens only for people with access.
- **Access until** grants access for a limited time (a consultant, an audit) and ends it automatically.
- **Recent access changes** lists each change and its author.
- **Access requests** from people who cannot open the report appear at the top of the **Library**: **Allow viewing** or **Decline**. With row-level
  security, add a rule for the person as well; without one they see no data.
Groups are recommended over individual people: a new team member then only needs to be added to the group.

### Workspaces

A workspace puts several reports behind one link, with a menu. Reports can be in more than one.

1. **Workspaces → ＋ New workspace** (admins). Enter a name.
2. **＋ Add group** makes a heading in the menu, such as *Sales*. **＋ Add report** puts reports under it. Drag a row, or press ↑ and ↓, to reorder.
   **Menu preview** shows what people will see.
3. **Save**, then **Copy link** and send it.

A workspace gives nobody access. People see only the reports that were shared with them.

### Groups

Share with a group instead of with each person: whoever joins the group gets its reports. Admins open **Groups → ＋ New group**, enter a code and a
name, then choose who belongs to it:

- **Email list:** the addresses you type.
- **By email domain:** everyone whose address ends in your domain, also people who join later.

**Used in** lists the reports the group opens. The code cannot be changed later.

### Schedule

In the **Schedule** tab: **Daily**, **Weekly**, **Monthly** or **Specific dates**, and the run times (**+ Add a
time** for several a day), then **Save schedule**. With several runs a day on a report with Snapshots, choose whether every run is kept as a separate
version (for example 10:00 and 15:00 in the period list) or the last run replaces the earlier ones. **Today** shows which
runs are complete, being retried or missed. **Pause all** stops the schedule without deleting it. Under **E-mail this report**,
**+ Schedule email** sends the report after each refresh or on fixed days: the link only, the data as Excel, or
the report file. Only people who have access to the report receive it. Email must first be set up by your administrator.

![The Schedule tab: every day at 07:00, with weekly, monthly and fixed dates as further choices](img/schedule.png)

### Alerts

At the bottom of the **Schedule** tab, admins add a message (Telegram, Slack or Teams) for when a number crosses a limit: select the
number, the rows it counts (for example the latest day, region North), the condition and the channel. The current value is shown
next to the limit. **Send test** shows the message in the channel before you save. Alerts are checked after every refresh, not
between refreshes, and not when the source delivered only part of the data.

![A new alert: revenue of the latest month below 600,000, sent to a Slack channel; the current value is next to the limit](img/alert.png)

### Channels

For admins. **Channels** holds the ways out: **+ Add bot** for Telegram, **+ Add channel** for Slack and Teams (**How to create a webhook** shows the steps),
and **+ Add schedule** to send a report to one of them. **Send now** on a schedule sends it once, as a test. See
[slack-teams.md](slack-teams.md). A message when a number crosses a limit is set in the report: **Schedule → Alerts**.

### Usage

**Activity** shows the views in the last 30 days, the viewers, and the recent refreshes with their
results. A report without views is a candidate for retirement.

### Delete and restore

Admins delete a report in the **⋯** menu of its row: **Delete report…**. A deleted report is kept in **Trash** for 30 days and can be restored with its code and
sharing settings. After 30 days it is permanently deleted.

### Health

For admins. **Needs attention** lists what failed: a refresh, a connection, a backup, a metric that moved away from its reference figure. Each line says
what happened and where to fix it. When nothing is listed, nothing needs you.

**Server resources** shows the memory, the processor and the disk. **Memory for queries and refreshes** is the limit for everything Dixi runs at the same
time. Leave it empty: Dixi then uses what the server has. Enter a smaller number to keep memory free. When the limit is reached, new queries wait
for their turn, and whoever has the fewest running goes first, so one busy team does not hold up the others.

### Settings

For admins. **Topics** lists the topics in use: rename one everywhere, or remove it. **Branding** sets your name, logo and colors. **Approvals** asks for a second
person before numbers change. **AI assistant** connects your own AI account ([ai-assistant.md](ai-assistant.md)). **Maps** holds the areas for filled
maps. **Backups** makes and downloads a copy of all data ([install.md](install.md#9-backup-and-restore)).

### Verify numbers

**Explore → Tables** lets editors filter, group and total a table, or the data inside
a report, without writing SQL, and **Compare** a figure with its source table, group by group.

### Move a report from another tool

**+ Add → Report → Move from another tool** compares the numbers of the old report with the new one
before it is published. For a report that is already in Dixi: **Overview → Compare with the old report**. See `move-a-report.md`.

### The company handbook

**Catalog → Handbook** holds what people at your company know and the data does not say, so that every AI
connected to Dixi knows it too. Each entry holds one fact:

![The handbook: terms, exclusions, events and thresholds, and when each one is sent to an AI](img/handbook.png)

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

### Reference figures

A certified definition can stay the same while its number changes: someone edits the model, or the source loads a
month again. Give each important metric a few numbers from closed books, and Dixi calculates them again every night. Open the metric in
**Catalog → Metrics → Reference figures → Add figure**:

- **Period:** a closed month, quarter or year, or any two days, e.g. for a 4-4-5 calendar. If the model has no date field, select **Value of a field**.
- **Scope** (optional): up to two conditions, e.g. Region is North. A total can match while two regions are wrong.
- **Figure:** the number as it stands in your closing file, with a point for decimals. Dixi shows its own number after you save, not before.
- **Allowed difference:** 0.1 % unless you change it. For a figure of 0, enter an amount.
- **Where it comes from:** required, e.g. “Finance closing file, Nov 2026”.

A good start is three figures: a recent month, the same month last year, and one region.

![Net revenue with three reference figures: November of both years match, October is 1.8% lower](img/metric-figures.png)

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
- When a refresh fails, people who can edit the report see the reason, including the name of any connection that needs a new sign-in.
  Readers, and editors who see only part of the rows, see “The last refresh failed.”
