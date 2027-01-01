# Create a model

Turn a table into something people can explore: clear names, the right totals, joined tables, and rules for who sees what.

**For** admins, and editors who may use a connection. **You need** a [connection](connect-your-data.md) to a database or warehouse, or a table from
[Data entry](data-entry.md). People who explore the model get no access to the connection itself.

## Steps

1. Open **Explore → Models → ＋ New model**. To start from a query, choose **New from SQL**: see [write-sql.md](write-sql.md).
2. **Source:** enter a name and a description, select the connection, the schema and the table, and click **Load columns**.
3. **Dimension tables** (optional): add tables such as stores or products, and match their key.
4. **Fields:** give each column a name that people use, and check its role and its total.
5. **Build access:** add the people or groups who may explore the model.
6. Click **Save and explore**.

The other parts of the page are optional and are described below.

## Source and dimension tables

Queries run with the account of the connection. A dimension table describes the rows of the main table: the region of a store, the brand of a product.
Click **＋ Add a dimension table**, select it, and match one to three key columns. A model can have up to 8.

- Each key must be **unique** in its table. Dixi checks this at the source when you save, because a key that occurs twice would count rows twice.
- Rows without a match stay in the totals and are shown as *(empty)*.

## Fields

| Setting | What it does |
|---|---|
| **Label** | The name that people see and use in formulas |
| **Type** | Number, date, text or yes / no. A text that holds dates can be read as a date. **Times are in UTC** reads the hours on the clock of Dixi |
| **Role** | Dimension (to group and filter) or measure (to total) |
| **Aggregation** | How a measure is totaled: sum, average, count… |
| **Format** | How a number is written, e.g. money, percent or duration |
| **Drill down to** | The next level, e.g. from region to store |
| **Hide** | Nobody can view, filter, group or download the column. Columns that look like personal data are hidden from the start |

### Order and colors of values

The order and colors you set here are used by every chart, table, filter list and report made from a dashboard.

![The dialog for the values of Region: drag to order them, click a square for a color](img/values-order.png)

- **Order:** click **Order and colors…** next to a text field and drag the values into order, for example S, M, L, XL. On a phone or with the
  keyboard, use **↑** and **↓**. Values that are not in the list follow it, A to Z. In Explore, **▾ on the field → Sort** shows **Model
  order**; A → Z and sorting by a measure are still there for one view. **Use A → Z** removes the order.
- **Colors:** in the same dialog, click the square next to a value and select a color, or enter one such as `#1f9d63`. The value then has this
  color wherever a chart is colored by the field, and no other value takes it by default. A color that is hard to see on a light or a
  dark page is drawn in the nearest shade that is not; the dialog shows which one. Bars that are not split by color keep one color.
- Click **Done**, then **Save model**. Reports made earlier from a dashboard need a new report draft.
- **Row-level security:** a person limited to some rows sees the order and colors of the values in those rows only. Other names are not
  sent to the browser.

### Durations

For a number that holds seconds, minutes or hours, select **Duration** under **Format**. Dixi writes `0:04:35` (hours,
minutes, seconds) up to one hour, `5:30` up to one day and `2 d 4 h` from there. Files you download keep the plain number.

## Sales and targets in one model

A model can hold up to four tables of figures, for example sales, targets and stock. Each table is totaled on its own and then
joined on the fields they share, such as store and month. In the field list, the measures stand under the name of their table.

**To add a table:** **Models → Edit → More fact tables → ＋ Add a fact table**. Match its columns to the
fields of the model, then click **Check the matches**. Dixi compares the values at the source, detects whether the dates are daily,
monthly or coarser, and shows values that do not exist in the model.

What you can do with it, and what to know:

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
- **Weeks run from Monday to Sunday.** If all dates of a table are, for example, Sundays, Dixi cannot know whether they end a week or start one. It counts
  each for the week it falls in and shows a warning. If your weeks start on Sunday, use a SELECT that moves the date to the next Monday.

## Calculated fields

**＋ Add a calculated field** gives everyone the same formula, e.g. `SUM([Gross profit]) / SUM([Net sales])`. Fields that people propose from Explore
wait here until you click **Approve**. See [calculated-fields.md](calculated-fields.md).

## Restrictions

- **Required date filter**, for large tables: every query must filter on this date, usually the partition column.
- **Row-level detail:** whether people may view and download the underlying rows.
- **Worth a look:** whether Dixi points out unusual values, with up to 5 queries every 4 hours. See [find-trends.md](find-trends.md#worth-a-look).

## Who may explore it, and which rows

**Build access** lists the people and groups who may explore the model, use it on dashboards and query it through an AI. The owner and admins always may.

**Row-level security** limits the rows. Select the column that decides, such as *Region*, then add a rule per person or group: allowed values,
separated by commas, or `*` for all rows. With **Shared table**, the model also uses the rows of **Access → Row-level security**, so you enter them once for all
reports and models: see [data-scopes.md](data-scopes.md).

**As soon as a column is selected, a person without a rule sees no rows.** The owner of the model and admins see all rows.

## Check the model

1. Open it in Explore. Compare one total, e.g. last month's revenue, with a number you already trust.
2. Total the same measure by a field of a dimension table. The grand total must stay the same.
3. With row-level security: ask one person of each group to open the model and tell you the total they see.

## Common problems

| Problem | What to do |
|---|---|
| **＋ New model** is missing | You may not create models. Ask an admin for access to a connection. |
| A key is not unique | The dimension table holds a value twice. Use a SELECT that gives one row per key. |
| Totals grew after a join in your own SELECT | The join repeats rows. Add the second table as a dimension table instead: Dixi checks its key. |
| A code such as 007 is added up | Its role is measure. Change it to dimension. |
| A person sees nothing | There is no rule for them, or its value is spelled differently from the data (`North` is not `north region`). |

## Next

- Explore the model: [explore-data.md](explore-data.md)
- One definition of each number for all models: [metrics-catalog.md](metrics-catalog.md)
