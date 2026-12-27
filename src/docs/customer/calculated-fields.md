# Create calculated fields

Make a new field from the fields of a model: a group, a range, a ratio, a comparison with last year.

**For** people who build views in Explore, and for model owners, who can add a field for everyone. **Where:** **Explore → Create calculated field**.

## 1. Two kinds, one box

| The formula… | gives | and is used |
|---|---|---|
| has no total: `IF [Net sales] >= 500 THEN "Large" ELSE "Small" END` | one value for **each row** | like a column: group, color, filter, Top N. A number is added up; change this to average, highest… in the view |
| has a total: `SUM([Gross profit]) / SUM([Net sales])` | one number for **each group** of the view | as a measure |

The line under the box says which kind it is, and the first values appear below it. A formula cannot mix both:
`[Net sales] / SUM([Net sales])` is refused. For a share of the total, use the quick calculation **Percent of total**.

![The dialog: a formula, the line that says it gives a text for each row, and how many rows have each value](img/field-calculated.png)

A condition can stand inside a total: `SUM(IF [Channel] = "Online" THEN [Net sales] ELSE 0 END)`.

## 2. What a formula can contain

| | |
|---|---|
| Fields and constants | `[Net sales]` · `500` · `"North"` · `DATE("2026-01-31")` · `TRUE` `FALSE` |
| Conditions | `IF … THEN … ELSEIF … THEN … ELSE … END` · `=` `<>` `<` `<=` `>` `>=` · `AND` `OR` `NOT` · `[Region] IN ("North", "South")` |
| Empty values | `ISNULL([Discount])` · `IFNULL([Discount], 0)` |
| Totals | `SUM` `AVG` `MIN` `MAX` `COUNT` (filled values) `COUNTD` (different values) `MEDIAN` `PERCENTILE([Order value], 0.9)` `STDEV` |
| Totals of totals | `AVG(PER([Customer ID], SUM([Net sales])))`: see *Per customer, per day* below |
| Text | `LEFT([Code], 2)` `RIGHT([Code], 2)` `LENGTH` `UPPER` `LOWER` `TRIM` `CONTAINS([Name], "outlet")` `STARTSWITH([Code], "S")` `REPLACE([Code], "-", "")` `CONCAT([City], ", ", [Country])` |
| Numbers | `+` `-` `*` `/` `ABS` `ROUND([Net sales], 1)` `FLOOR` `CEILING` |
| Dates | `YEAR` `QUARTER` `MONTH` `DAY` `WEEKDAY` (1 = Monday … 7 = Sunday) `HOUR` `TODAY()` `DATEADD("month", 1, [Order date])` `DATEDIFF("day", [Order date], [Delivered date])` |

`DATEADD` accepts day, week, month, quarter and year; `DATEDIFF` accepts day, month and year. Months and years are counted
on the calendar: from 31 January to 1 February is one month.

## 3. Rules

- **Empty stays empty.** A calculation with an empty value gives an empty value. A condition on an empty value counts as not
  met, so `ELSE` applies. Without `ELSE`, the result is empty. Dividing by zero gives an empty value.
- **All results of an `IF` have the same type**: text, number, date, or yes / no.
- **Dates are compared by day**, whatever time they carry. Only `HOUR` reads the time.
- **`TODAY()` is the day on the clock of your Dixi installation.** In a published report it is the day the report was refreshed.
- **Upper and lower case** follow the source. MySQL and SQL Server usually treat “online” and “Online” as the same.
- **Hidden fields cannot be used**, by anyone, including the model owner: a group made from a hidden salary would still show it.
- Row-level security applies first: a calculated field never shows a row outside the reader's scope.
- On a model that requires a date filter, the filter must be on the date field itself, not on a field calculated from it.

### Median, percentile and standard deviation

- `MEDIAN([Order value])` is the value in the middle: half of the orders are smaller. A few very large orders move the average, not the median.
- `PERCENTILE([Delivery minutes], 0.9)` is the value that 90% of the rows do not exceed. The share is a constant between 0 and 1. A place between two
  rows is calculated on the straight line between them, the same as `PERCENTILE.INC` in Excel.
- `STDEV([Order value])` is the spread around the average, for a sample (`STDEV.S` in Excel). One row has no spread, so the result is empty.
- Without a formula: **▾ on the measure → Aggregation → Median**, **Percentile…** or **Standard deviation**.
- They look at the **rows of the table**. If the table has one row per order line, this is the median order line, not the median order.
- Empty values are left out. The results are exact, not estimates, and the same on every type of connection. MySQL needs version 8.0 or later (MariaDB 10.2).
- The median of a year is not the median of its months. So there is no running total, year to date or moving average of them, and Dixi says so.
- **In a report made from a dashboard**, a median or a percentile keeps every different value of the field in the data of the report. On a field
  with many different values, such as order value to the cent, the report can become too large; Dixi then says so. Standard deviation has no such limit.

### Per customer, per day: totals of totals

`AVG([Net sales])` is the average **row**. For the average **customer**, or the average **day**, two steps are needed: a total for each customer, then the
average of these totals. `PER` does the first step, the aggregation around it the second.

| Question | Formula |
|---|---|
| What does an average customer spend? | `AVG(PER([Customer ID], SUM([Net sales])))` |
| What does the customer in the middle spend? | `MEDIAN(PER([Customer ID], SUM([Net sales])))` |
| What is sold on an average day? | `AVG(PER([Order date], SUM([Net sales])))` |
| How many customers ordered at least 3 times? | `SUM(PER([Customer ID], IF COUNTD([Order ID]) >= 3 THEN 1 ELSE 0 END))` |
| What does a store sell on its average day? | `AVG(PER([Store], [Order date], SUM([Net sales])))` |

Without a formula: **▾ on the measure → Per customer, per day…**, then select the field and what to show.

![Average revenue per customer in each region](img/explore-per-customer.png)

- **PER works inside each group of the view.** In a chart by region, a customer who buys in two regions has one total in each. The grand total has one
  total per customer, so it is not the sum or the average of the lines above it.
- **Filters and row-level security apply first.** With a filter on March, a customer's total is the total of March.
- **Only days (customers, stores) that have rows are counted.** A day on which the store was closed is not a day with 0 sales.
- **Rows without a customer are left out**: all unknown customers together are not one very large customer.
- A date in `PER` always means the day. For another period use a calculation, such as `MONTH([Order date])`.
- `PER` accepts 1 to 3 fields, then a total. It cannot stand inside another `PER`. A view can use up to 3 different sets of fields.
- Such totals do not add up over periods, so there is no running total, year to date or moving average of them. They are not available in a cohort.
- On a model with several fact tables, all fields of one `PER` belong to the same fact table or to tables it is joined with.
- **In a report made from a dashboard**, the data then contains one row per customer (or day) and group. With very many customers the report can become too large;
  Dixi then says so.

### Parameters: what if

A parameter is a number that every reader can move, for example a price change from −20% to 20%. Charts that use it follow the slider.

1. In Explore, click **⇿ Create parameter**. Enter a name, the format, the lowest and highest value, the step and the start value.
   A percent is entered as people write it: 5, not 0.05.
2. Use its name in a calculated field: `SUM([Net sales]) * (1 + [Price change])`.
3. Move the slider above the chart, or type a value. **↺** goes back to the start value. **▾** edits or deletes the parameter.

![Revenue and new revenue by region, with a slider for the price change above the chart](img/explore-parameters.png)

- **It also works inside a row**: `IF [Order value] >= [Large order from] THEN "Large" ELSE "Small" END` moves orders between groups.
- **On a dashboard and in a report made from it**, the sliders are above the charts. The same name in two charts is one slider. In the
  Dashboard Builder, the value you set is saved with the version, and the report opens with it. What a reader sets is seen only by that
  reader, and only until the page is loaded again.
- **Speed**: when the parameter stands outside `SUM(…)`, `AVG(…)` and so on, moving it asks the database nothing. Inside, Explore and dashboards
  ask again when the slider rests; a report calculates it from the data it contains.
- **Size of a report**: a parameter inside a row keeps the different values of the fields it is compared with, in the same way as a median.
- A parameter belongs to the view, not to the model. A formula that uses one cannot be proposed for the model.
- An image of a chart names the values it was drawn with.

## 4. Groups, ranges and date levels, without a formula

- **Create group…** (right-click a text field): put values into groups such as *Flagship* and *Standard*. Everything else goes to
  *Other* or keeps its own name. An empty value stays empty. Values that appear after the group was saved go to *Other*; open the
  group to see them marked **new**. At most 50 groups and 500 values.
- **Create ranges…** (right-click a number): ranges of the same width, or your own bounds such as `0, 100, 500`. A range includes
  its lower bound and not its upper bound: 100 belongs to `100 – <200`.
- **Histogram** (Show Me, with one number selected) counts the rows in each range. Ranges without rows are drawn at 0. The line above
  the chart shows the number of rows, the lowest, median, average and highest value, the standard deviation, and the number of empty values.
- **▾ on a date field** offers **Week** (starts on Monday), **Weekday**, **Month of year** (one line per year on top of each other: put
  *Year* on Color) and **Hour**, for fields that carry a time.
- **Times are in UTC**: when a source stores times in UTC, the model owner selects this option for the field (Models → Edit → Fields). Days,
  weeks and hours are then read on the clock of your Dixi installation. It is not available in time zones with daylight saving;
  convert the time in the SELECT of the model instead. On very large tables, reports made from a dashboard read the whole table
  for such a field.

![Two stores are in the group Pilot stores, every other store goes to Other](img/field-group.png)

## 5. Comparing with another period

Right-click a measure (or ▾ on its pill). To see the number and its change side by side, add the measure twice and set the second one.

| Choose | You get |
|---|---|
| **Same period last year** | the value a year earlier, the difference, or the % difference |
| **Previous period** | the same for the period just before: last month, last week, yesterday |
| **Same weekday last year** (by day) | 364 days earlier, so that a Monday is compared with a Monday |
| **Year / Quarter / Month to date** | the total since the start of the year, quarter or month |
| **Moving average…** | the average of the last 2 to 60 periods |

![Revenue by month, and below it the change against last year; the current month is compared day by day](img/field-last-year.png)

- **The same number of days is compared.** With data up to 21 December, December is compared with 1–21 December of last year and with
  1–21 November, never with the whole month. A line above the chart says so. “Up to” is the latest day that has data, not today.
- **Weeks** are compared with the week 52 weeks earlier, so weekdays match. 29 February is compared with 28 February.
- **A date is needed**: on Columns or Rows, or in a filter. *Net sales by region, This month* works without a date on the chart.
- **Filters keep their meaning.** Only the date window moves. *Top 5 stores* are the five of the period shown, followed back in time.
- **No value to compare with** leaves the cell empty: a store that opened this year has no % difference. A store that closed stays
  in the list, so that totals add up.
- Ratios such as a margin % are worked out again from their parts, not added up. **To date** and **Moving average** are not available for
  distinct counts, because the same customer can appear in several months.
- **Holidays that follow the lunar calendar** (Lunar New Year, for example) fall in different months each year. Dixi compares calendar dates and does not adjust
  for them: compare January and February together.
- In **Ask**, write *net sales by month vs last year* or *net sales by store vs previous month*. AI assistants connected to Dixi can use the same comparisons.
- **Make report draft** keeps comparisons. The report then holds the earlier period as well, day by day, so it is larger. The
  comparisons of one dashboard must use the same date field.

## 6. Sharing a field

A new field belongs to the view (**local**) and works at once, also on dashboards and in reports made from them. To share it,
right-click the field → **Add to model**. The model owner approves it under **Explore → Models → Edit → Calculated fields**;
then it is available to every view, dashboard and AI assistant that uses the model.

Certified metrics (**Data → Catalog**) and the numbers a report declares accept only totals of plain fields.

## 7. Common problems

| What you see | Why, and what to do |
|---|---|
| The result is empty | One of the fields is empty on those rows, or something is divided by zero. Give empty values a number: `IFNULL([Discount], 0)` |
| `IF` leaves rows without a value | No condition applied and there is no `ELSE`. Add one |
| The formula with `IF` is refused | Its results have different types, such as a number and a text. Use one type everywhere |
| A field you know is not in the list | It is hidden in the model. Ask the model owner to show it, or to share a field made from it |
| `=` finds fewer rows than you expect | The text differs in capitals or spaces, and your database minds. Compare `LOWER(TRIM([Channel])) = "online"` |
| The model still asks for a date filter | Filter the date field itself, not a field calculated from it |

## Next

- Build the chart: [explore-data.md](explore-data.md)
- Forecasts, clusters and tests: [find-trends.md](find-trends.md)
