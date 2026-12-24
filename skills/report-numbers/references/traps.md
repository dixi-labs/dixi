# Traps: how to find them, how to correct them

Written in common SQL; adapt names and date functions to the database.

## A join repeats rows
**Sign:** the total is higher than the source, often by an odd factor.
```sql
-- rows with the same key in the table you join to: must return nothing
SELECT store_id, COUNT(*) FROM stores GROUP BY store_id HAVING COUNT(*) > 1;
-- before and after the join: both columns must be equal in both lines
SELECT COUNT(*), SUM(amount) FROM sales;
SELECT COUNT(*), SUM(s.amount) FROM sales s LEFT JOIN stores t ON t.store_id = s.store_id;
```
**Correct:** reduce the other table to one row per key first (latest version, or aggregate), then join. Not `SELECT DISTINCT` on the result: it
also removes two real sales of the same amount.

Two fact tables (sales and refunds, sales and targets) are never joined row by row. Aggregate each to the same level, then join the two results.
Refunds that only name an order (`order_id`, `refunded_at`): join them to the orders first, one order per refund, to learn the store and the date of the order. Then aggregate.
Decide whether a refund belongs to the month of the order (closed months still change) or the month it was paid (they do not), and say which.

## A join loses rows
**Sign:** the total is lower than the source; new shops or products are missing.
```sql
SELECT COUNT(*), SUM(s.amount) FROM sales s LEFT JOIN stores t ON t.store_id = s.store_id WHERE t.store_id IS NULL;
```
**Correct:** `LEFT JOIN` and `COALESCE(t.region, 'Unknown')`. Watch a `WHERE t.region = …` after a `LEFT JOIN`: it turns it back into an inner join.

## An average of averages
**Sign:** the average basket in total is not revenue divided by orders.
**Correct:** return `SUM(revenue)` and `COUNT(*)`, divide at the end: `SUM([revenue]) / SUM([orders])`. The same for rates, margins, shares.

## Distinct counts added up
**Sign:** customers per month add up to more than customers per year; both are right, the sum is not.
**Correct:** one query per level that is shown. In `spec.json`: `"customers": { "notAcross": ["month", "store"] }`.
One query can hold all levels, when the total is a line of its own: `GROUP BY GROUPING SETS ((month), (month, region), (month, region, store))`. Without
grouping sets (SQLite), use one small query per level: `customers_total`, `customers_region`, `customers_store`.

## An unfinished period
**Sign:** the last month falls on every chart.
```sql
SELECT MAX(order_date) FROM sales;                                        -- how far does the data go?
SELECT order_date, COUNT(*) FROM sales GROUP BY order_date ORDER BY order_date DESC LIMIT 10;   -- is the last day whole?
```
**Correct:** stop at the last complete period, or compare the same number of days and say so.

Look at the other end too: rows dated after the day of the export (a refund next month) are typing errors, plans or test data. Find out which, and say what you did with them.

## The last day is cut off
**Sign:** the last day of the period has hardly any sales.
**Correct:** `ts >= '2026-11-01' AND ts < '2026-12-01'` in place of `BETWEEN '2026-11-01' AND '2026-11-30'`.

## The wrong day because of the time zone
**Sign:** daily totals differ from the shop's own list, the month total by a little.
**Correct:** convert to local time first, then cut to the day.

## Conditions that quietly drop empty values
`status <> 'cancelled'` also drops the rows where status is empty. Write `COALESCE(status, '') <> 'cancelled'`, and check how many there are.

## Status that changes later
Orders of last week are cancelled this week, so the same query gives another number tomorrow. Say on the report when the data was read; for closed
periods agree a date after which the number stands.

## One thing, several spellings
```sql
SELECT LOWER(TRIM(region)), COUNT(DISTINCT region) FROM stores GROUP BY LOWER(TRIM(region)) HAVING COUNT(DISTINCT region) > 1;
```
**Correct:** group by a code and show the name from one list.

## Numbers that are text (CSV, Excel)
`1,234`, `1.234,50`, `12%`, `-`, `(300)`: in a sum they are often skipped without a message. Convert them, and count the rows that did not convert.
Look for subtotal and total rows inside the sheet: they are added a second time.

## Money
Two currencies are never added. Say which rate, and of which day. Tax included or not has to be the same on both sides of a ratio.

## Growth from very little
From 2 to 10 is +400%. Show the two numbers too. From zero there is no percentage: write “new”.
