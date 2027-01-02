# Query data with SQL

Write one SELECT, see the first rows, and open the result as a chart.

**For** people who know SQL and may create models. **You need** a [connection](connect-your-data.md) that is shared with you. SQL is never
required: without it, use [Explore](explore-data.md).

## Steps

1. Open **Explore → Models → New from SQL** and select the connection.
2. Write one `SELECT` or `WITH … SELECT`:

   ```sql
   SELECT s.region, o.order_date, SUM(o.amount) AS revenue
   FROM orders o JOIN stores s ON s.store_id = o.store_id
   GROUP BY s.region, o.order_date
   ```

3. Click **Run** (Ctrl+Enter). It shows the first 200 rows, the type of each column and the time taken. Select a part of the text to run only that part.
   An error is shown beside its line when the database says where it is.
4. Click **Create model and explore**. The SELECT is saved as a model and opens in Explore. Only you and admins can open it until you share it
   under **Models → Edit → Build access**. Columns that look like personal data are hidden in it.

![A query in Explore and its first rows](img/explore-sql.png)

## The editor

- **Suggestions** appear while you type: tables after `FROM`, columns after an alias such as `s.`, keywords of the database,
  names given with `AS` in `ORDER BY`. Only names that the connection may read are listed.
- Ctrl+Space opens the list. Tab takes the first name. Enter takes a name only after you moved to it with an arrow key; otherwise it starts a new line.
- Tab indents, Shift+Tab goes back, Ctrl+/ turns lines into comments. Press Esc, then Tab, to leave the editor.
- The query boxes under **Access → Row rules → Import / export** use the same editor; Ctrl+Enter tests the query there.

## Limits

- **Reading only.** One statement, at most 60 seconds, and a limited number of queries per person and minute. Dixi refuses SQL that writes, and
  functions that read server files or reach other systems.
- **`WITH` is not supported on SQL Server.** Create a view instead.
- **A model does not keep `ORDER BY`.** Sort in the chart.
- **Dates:** on Trino and Athena, compare a date column with a date: `order_date >= DATE '2026-01-01'`.

## Check the result

1. Count the rows: `SELECT COUNT(*) FROM orders`. Then count again after each `JOIN`. If the number grows, the join repeats rows and every sum is too high.
2. Compare one total with a number you already trust.
3. In Explore, look at **Number of rows** and at the rows behind one mark.

## Common problems

| Problem | What to do |
|---|---|
| **New from SQL** is missing | You may not create models. Ask an admin. |
| A table is not in the suggestions | The account of the connection has no right to read it. Ask the person who manages the connection. |
| The query stops after 60 seconds | Read fewer rows: filter on a date, or total in the database with a view. |
| The statement is refused | It holds more than one statement, writes something, or calls a function that Dixi does not allow. |
| A measure is counted as text | The column holds text. Cast it in the SELECT. |

## Next

- Name the fields, join more tables, limit the rows: [create-a-model.md](create-a-model.md)
- Turn the result into a chart: [choose-a-chart.md](choose-a-chart.md)
