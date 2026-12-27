# Example 1: you have a file and do not know what to do with it

Mia runs three coffee corners at Harbor Lane Market. The till gives her an export: 9,034 rows. Every Sunday she plans the shifts of next week by
feeling. In this example you turn the file into a page that tells her when she needs a second person behind the counter.

**You learn:** how to find a question in a raw file, what one row is, how to check a report, and how to improve a first draft.

**You need:** Dixi with an admin account, any AI chat (a free one is enough), and this file:
[coffee-orders.csv](files/coffee-orders.csv). A file of your own, or one from Kaggle, works the same way.

![The finished report: three numbers, and for each store the orders per hour and weekday](img/case-raw-report.png)

---

## 1. Look at the file before you do anything

Open it in Excel. These are the first rows (without `category`, `unit_price` and `payment`):

| order_id | line | order_date | order_time | store | product | quantity | amount | status |
|---|---|---|---|---|---|---|---|---|
| 10001 | 1 | 2026-10-19 | 07:26 | Riverside | Cheese toast | 1 | 5.20 | completed |
| 10001 | 2 | 2026-10-19 | 07:26 | Riverside | Croissant | 1 | 2.90 | completed |
| 10002 | 1 | 2026-10-19 | 07:41 | Riverside | Flat white | 1 | 4.20 | completed |
| … | | | | | | | | |

Answer three questions:

- **What is one row?** The first two rows have the same `order_id`, with `line` 1 and 2. So one row is one *product in an order*,
  not one order.
- **Which rows should not count?** The filter on `status` shows `completed` and `cancelled`.
- **Which dates?** 19 October to 29 November 2026: exactly six weeks. Good, every weekday is in there six times.

## 2. Find the question

A file does not contain a question. It contains answers to some questions and not to others. Go through the columns and ask who could use them:

| Columns | They could answer | For whom? |
|---|---|---|
| `product`, `quantity` | What sells best? | The person who buys. But the menu is fixed until spring |
| `payment` | Who still pays cash? | Nobody decides anything with it now |
| **`order_time`, `store`** | **When is it busy, and where?** | **Mia, every Sunday, for the shift plan** |

The third one has a person, a day and a decision. Take that one and leave the others out.

> **No idea at all?** Ask an AI chat: *“I have a table with these columns: … One row is one … Give me five questions it can answer. For each one, say who
> would ask it and what they would do differently after the answer.”* Column names are enough, do not paste personal data. The AI makes the list,
> **you** choose: only you know which decision is real.

## 3. Choose the numbers

| Number | Calculation | Why |
|---|---|---|
| **Orders** | Each `order_id` once, completed only | One order is one customer at the counter |
| **Orders in a usual hour** | Orders of, say, all Saturdays at 10:00, divided by the number of Saturdays | This is what Mia plans with |
| **Revenue** | Sum of `amount`, completed only | To see what an hour is worth |
| **Average order value** | Revenue ÷ orders | Says if a busy hour is also a good one |

Split by store, weekday and hour. Mia knows from experience: one person can handle about 12 orders an hour.

## 4. Work out one number by hand

In Excel, type this in an empty cell. Column `J` is `amount` and column `L` is `status`:

```text
=SUMIF(L:L,"completed",J:J)
```

The result is **39,879.60**. Write it down, it is your proof for later. (In some languages Excel wants `;` instead of `,` between the parts.)

## 5. Put the file into Dixi

1. Open **Data entry**, click **+ New**, then **Upload file**.
2. Name it *Coffee orders*.
3. Click **Fill from a sample CSV…** and choose the file. Dixi reads the columns and their types.

   ![The columns of the file, with their types](img/case-raw-columns.png)
4. Click **Save**. Then choose the same file again under **Add data**. Dixi checks all rows and shows the first ones.

   ![9,034 rows passed all checks](img/case-raw-check.png)
5. Click **Submit**. Your file is now a table that reports can read.

## 6. Describe the report

Open **Reports → Build with AI**, then **Start** under **Use any AI chat**. Paste this:

```text
Who reads it, and when: Mia runs three coffee corners. Every Sunday she plans the shifts of next week.
What she decides with it: when a second person is needed behind the counter.
The numbers: orders; revenue; average order value = revenue / orders; and orders in a usual hour =
the orders of one weekday and hour, divided by how many of these weekdays the data has.
Split by: a heatmap of hour (rows) and weekday (columns) for each store, and a table per store.
One row of the table is one product in an order. Count each order_id once.
Rows that do not count: status "cancelled".
The dates: everything in the table, no comparison.
```

Click **Next: choose the data** and fill in:

| Field | Value |
|---|---|
| Report name | When are the coffee corners busy |
| Connection | Dixi tables |
| Main table | `coffee_orders` |
| Period | All dates |
| Compared with | No comparison |

![The request and the data](img/case-raw-describe.png)

Click **Generate brief**, then **Copy and open ChatGPT** (or Gemini, or Claude), and send it. Copy the reply with the **Copy** button of the chat, paste it into
Dixi and click **Check and preview**. If you have no AI at hand, paste [the answer at the end of this page](#an-answer-you-can-paste).

## 7. Doubt it

Look at your number from step 4 first.

| The report says | Then |
|---|---|
| Revenue **$39.9K**, orders **5.74K** (5,738 in the table) | Correct |
| Revenue $41.5K | The canceled orders are in it |
| Orders 8.69K | It counts rows, not orders |

Now read the heatmap as Mia would. Often a first draft shows the **sum**: *Riverside, Saturday, 10:00 — 140 orders*. The number is right and
still useless, because it adds up six Saturdays. Mia needs one usual Saturday: 23.

This is normal. A first draft shows you what you forgot to say. Write it under **Requested change** and take it to the same chat:

```text
The heatmap adds up six weeks. Show the orders of one usual hour: divide by the number of these weekdays in the data.
```

![Before and after: 140 orders on all Saturdays, 23 on a usual one](img/case-raw-change.png)

## 8. Read the answer

- **Old Town** needs a second person **Monday to Friday, 8:00 to 10:00**: 14 to 18 orders an hour.
- **Riverside** needs one **on weekends, 10:00 to 13:00**: up to 23 orders an hour. On weekdays, never.
- **Hillcrest** never comes near 12. One person is enough.

Three sentences, and next week's plan is different. That is the test of a good report: not how it looks, but what changes.

## 9. Publish

Open **Reports → Drafts**, click **Publish**, confirm the dates. Then **Share** it with the people who need it.

Next month, upload the new export under **Data entry → Coffee orders** and click **Refresh data** in the **⋯** menu of the report. You do not need the AI again.

---

## The same with your own file

1. One row is one … ?
2. Which rows do not count?
3. Who decides what with it, and when?
4. Which three to five numbers?
5. What is one of them, worked out by hand?

If you cannot answer the third one, talk to the person before you open the AI.

## When something goes wrong

| What you see | What to do |
|---|---|
| **Fill from a sample CSV** shows one column only | The file is separated by something else. Open it in Excel and save it as `.xlsx` or “CSV UTF-8” |
| The file has a title above the table, or totals at the bottom | Use cleaning steps, see [case-weekly-excel.md](case-weekly-excel.md) |
| Some rows are refused | Dixi names the row and the column. Correct the file, or the type of the column under **Settings** |
| The total is too high | Rows counted twice, or canceled rows. Compare one day with the file |

## An answer you can paste

```text
===== FILE: spec.json =====
{
  "title": "When are the coffee corners busy",
  "period": { "window": "all", "until": "now", "history": true, "compare": "none" },
  "suggest": { "times": ["07:00"], "on": "daily" },
  "queries": [{"label": "main", "connection": "dixi", "file": "queries/main.sql", "time": "order_date"}],
  "model": {
    "scope": ["Completed orders only: cancelled orders are left out"],
    "columns": {
      "order_date": { "label": "Date" },
      "store": { "label": "Store", "use": "filter" },
      "weekday": { "label": "Weekday", "use": "breakdown", "order": ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] },
      "hour": { "label": "Hour", "use": "breakdown" },
      "orders": { "label": "Orders" },
      "revenue": { "label": "Revenue" },
      "same_weekdays": { "label": "Days of this weekday in the data" }
    },
    "metrics": [
      {
        "id": "orders",
        "name": "Orders",
        "formula": "SUM([orders])",
        "format": "number",
        "good": "up",
        "desc": "Each order once, however many products it has"
      },
      {
        "id": "revenue",
        "name": "Revenue",
        "formula": "SUM([revenue])",
        "format": "money",
        "good": "up",
        "desc": "Amount of all lines of completed orders"
      },
      {
        "id": "aov",
        "name": "Average order value",
        "formula": "SUM([revenue]) / SUM([orders])",
        "format": "money",
        "good": "up",
        "desc": "Revenue per order"
      },
      {
        "id": "usual",
        "name": "Orders in a usual hour",
        "formula": "SUM([orders]) / MAX([same_weekdays])",
        "format": "number",
        "desc": "Orders of this weekday and hour, divided by the number of these weekdays in the data"
      }
    ]
  },
  "page": {
    "subtitle": "Harbor Lane Market · for the shift plan",
    "currency": "USD",
    "filters": ["store"],
    "blocks": [
      { "chart": "kpi", "metric": "orders", "query": "main", "period": "all" },
      { "chart": "kpi", "metric": "revenue", "query": "main", "period": "all" },
      { "chart": "kpi", "metric": "aov", "query": "main", "period": "all" },
      {
        "chart": "heatmap",
        "metric": "usual",
        "query": "main",
        "by": "hour",
        "split": "weekday",
        "facet": "store",
        "sort": "label",
        "period": "all",
        "title": "When is each store busy? Orders in a usual hour"
      },
      { "chart": "table", "metrics": ["orders", "revenue", "aov"], "query": "main", "by": ["store"], "period": "all" }
    ]
  }
}
===== FILE: queries/main.sql =====
WITH o AS (
  SELECT order_id, order_date, store, substr(order_time, 1, 2) || ':00' AS hour,
         CAST(strftime('%w', order_date) AS INTEGER) AS d, SUM(amount) AS revenue
  FROM "coffee_orders"
  WHERE status = 'completed'
    AND "order_date" >= '{{from_date}}' AND "order_date" < '{{to_date}}'
  GROUP BY order_id, order_date, store, hour, d
), w AS (SELECT d, COUNT(DISTINCT order_date) AS same_weekdays FROM o GROUP BY d)
SELECT o.order_date, o.store, o.hour, substr('SunMonTueWedThuFriSat', o.d * 3 + 1, 3) AS weekday,
       COUNT(*) AS orders, ROUND(SUM(o.revenue), 2) AS revenue, w.same_weekdays
FROM o JOIN w ON w.d = o.d
GROUP BY o.order_date, o.store, o.hour, o.d, w.same_weekdays
ORDER BY o.order_date, o.store, o.hour
===== END =====
```
