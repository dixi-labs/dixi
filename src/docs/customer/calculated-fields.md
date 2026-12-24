# Calculated fields

New fields made from the fields of a model, in **Explore → Create calculated field**. For people who build views, and for
model owners, who can add them to the model for everyone.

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
| Totals | `SUM` `AVG` `MIN` `MAX` `COUNT` (filled values) `COUNTD` (different values) |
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

## 4. Groups, ranges and date levels, without a formula

- **Create group…** (right-click a text field): put values into groups such as *Flagship* and *Standard*. Everything else goes to
  *Other* or keeps its own name. An empty value stays empty. Values that appear after the group was saved go to *Other*; open the
  group to see them marked **new**. At most 50 groups and 500 values.
- **Create ranges…** (right-click a number): ranges of the same width, or your own bounds such as `0, 100, 500`. A range includes
  its lower bound and not its upper bound: 100 belongs to `100 – <200`.
- **Histogram** (Show Me, with one number selected) counts the rows in each range. Ranges without rows are drawn at 0. The line above
  the chart shows the number of rows, the lowest, average and highest value, and the number of empty values.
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
