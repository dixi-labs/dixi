# Example 2: you have a database and do not know which numbers to show

Lena is new. She is responsible for home delivery at Harbor Lane Market. The data is there, in a table called `deliveries`, and her manager says: “Make a
dashboard with the KPIs.” Which ones? Nobody can tell her.

In this example you let an AI interview you, agree on five metrics, put them in the **Catalog** so that everybody uses the same ones, and build a report on top.

**You learn:** how to get from a promise to a metric, why a percentage is always two numbers, and what the Catalog is good for.

**You need:** Dixi with an admin account and any AI chat. If you do not have a database, use this file: [deliveries.csv](files/deliveries.csv).
Load it as in [example 1, step 5](case-raw-file.md#5-put-the-file-into-dixi), with the name *Deliveries*. With a database, connect it first, see [connect-your-data.md](connect-your-data.md).

![The finished report: one area falls from 84 % to 57 %, the others stay where they were](img/case-metrics-report.png)

---

## 1. Do not start with a list of KPIs

Search for “delivery KPIs” and you find forty. Every one is reasonable, and together they say nothing. Start with what the
company **promises** and what it **fears**:

| | In words | So we want to know |
|---|---|---|
| Promise | “At your door within 60 minutes” | How often do we keep it? |
| Money | Every ride costs us something | What does one delivery cost? |
| Fear | The customer does not come back | How many complain? |

That is three questions, and three metrics are enough to begin with.

## 2. Let an AI interview you

An AI knows many metrics, but not your company. So do not ask it for a list. Ask it to ask **you**. Paste this into any chat:

```text
I am responsible for home delivery and have never defined metrics before. Interview me.
Ask one question at a time, in plain words, at most eight questions. Find out what we promise,
what I can decide, and which orders should not count. Then propose at most five metrics.
For each one: a name, one sentence that a new colleague understands, the calculation,
which rows do not count, and what I would do if it gets worse.

My table is "deliveries". One row is one order. Columns: delivery_id, order_date, minutes_taken,
area, vehicle, order_value, delivery_cost, complaint (1 or 0), status (delivered, failed, cancelled).
```

The questions are the valuable part. This is what it may look like (an AI words it differently each time):

> **AI:** What do you promise your customers?
> **Lena:** That the order arrives within 60 minutes.
>
> **AI:** An order was never delivered because nobody opened the door. Is it late, or does it not count?
> **Lena:** … It counts. The customer did not get the food.
>
> **AI:** And if the customer cancels before the driver leaves?
> **Lena:** Then it is not our fault. Leave it out.
>
> **AI:** If the on-time rate falls, what can you do?
> **Lena:** Change the areas of the drivers, or promise 75 minutes in one area.

The second question is worth the whole conversation. Look at November:

| Calculation | On-time rate |
|---|---|
| On time ÷ orders that were **delivered** | 822 ÷ 934 = **88.0 %** |
| On time ÷ orders that **should have been delivered** | 822 ÷ 964 = **85.3 %** |

Both can be called “on-time rate”. The first one gets *better* when drivers give up on difficult orders. No program can choose for you. That is why
the definition must be written down.

## 3. Write the metrics down

A percentage is always two counts, so write down the two counts first. The result of the interview:

| Short name | Meaning | Formula | Scope (rows that count) |
|---|---|---|---|
| `orders_to_deliver` | Orders that should have reached a customer | `COUNT([Delivery Id])` | Status **is not one of** cancelled |
| `on_time_deliveries` | Orders that arrived within 60 minutes | `COUNT([Delivery Id])` | Status **is one of** delivered; Minutes Taken **at most** 60 |
| `on_time_rate` | Of all orders to deliver, the share that arrived within 60 minutes. A failed delivery counts as not on time | `[on_time_deliveries] / [orders_to_deliver]` | |
| `cost_per_delivery` | What it costs us to bring one order | `SUM([Delivery Cost]) / COUNT([Delivery Id])` | Status **is one of** delivered |
| `complaint_rate` | Share of delivered orders with a complaint | `SUM([Complaint]) / COUNT([Delivery Id])` | Status **is one of** delivered |

## 4. Put them in the Catalog

The **Catalog** is where a metric lives once, for all reports. First Dixi must know the table:

1. **Explore → Models → New model**. Name it *Deliveries*, choose the connection (**Dixi tables** if you uploaded the file), the schema and the
   table, then click **Load columns** and **Save and explore**.

   ![A model: the name, the table and its columns](img/case-metrics-model.png)
2. **Catalog → New metric**. Fill in one row of the table above. For **Calculation method** choose **Explore model**, or **From other metrics** for
   `on_time_rate`. Show the two rates as a percentage and the cost as money.

   ![A new metric: the name, the meaning, the formula and the rows that count](img/case-metrics-new.png)

   Click **Save draft**, and repeat for the others.

> **Your AI is connected to Dixi?** (**Build with AI → How to connect**.) Then skip the typing. Say: *“Save these five metrics as drafts in the Dixi catalog, with the model
> Deliveries.”* It can also look at the table itself during the interview.

## 5. Check, then certify

A draft is a proposal. Before you certify it, let the people who will use it read the **meaning**, not the formula. Ask one of them:
*“An order fails because the address is wrong. Is it in this number?”* If they hesitate, change the sentence.

Then check one number by hand. In Excel, for November, with `order_date` in column B, `minutes_taken` in F and `status` in L:

```text
=COUNTIFS(B:B,">="&DATE(2026,11,1),B:B,"<="&DATE(2026,11,30),L:L,"delivered",F:F,"<=60")
```

It gives **822**. In **Catalog**, open a metric and click **Certify**.

![The five metrics in the Catalog](img/case-metrics-catalog.png)

From now on, Dixi compares every new report with the Catalog. A number that has the name of a certified metric and is calculated in another way is shown in the **Publish**
dialog, and blocked when Dixi is sure of the difference. Nobody has to argue in a meeting about whose number is right.

## 6. Build the report

**Build with AI → Start** under **Use any AI chat**. The definitions go into the request:

```text
Who reads it, and when: Lena, every Monday, before she talks to the drivers.
What she decides with it: which area needs other shifts, or a longer promise.
The numbers, exactly as in our catalog:
- Orders to deliver: orders whose status is not "cancelled".
- On-time rate: orders with status "delivered" and minutes_taken of 60 or less, divided by orders to deliver.
- Cost per delivery: sum of delivery_cost / number of orders, for status "delivered" only.
- Complaint rate: sum of complaint / number of orders, for status "delivered" only.
Split by: month and area. First the last month compared with the month before, then one line per area over
the months, then a table per area for the last month.
One row of the table is one order. Use order_date.
```

Choose the connection, the table `deliveries`, the period **All dates** and **No comparison**, then click **Generate brief**. The table has four columns with a date, so Dixi
asks which one you mean: choose `order_date` and click **Generate brief** again. Go on as in [example 1](case-raw-file.md#6-describe-the-report). A connected AI reads the definitions from the Catalog by itself: *“Build a report for Lena with the certified delivery
metrics …”*. An answer you can paste is [at the end of this page](#an-answer-you-can-paste).

## 7. Read the answer

- The on-time rate fell from 92.6 % in June to **85.3 %** in November. A total like this makes everybody a little worried and nobody does anything.
- The line per area shows it: **South fell from 84 % to 57 %**. North, Center and West did not change much.
- The complaints rose slowly from 2.0 % to **3.0 %**. That looks harmless. Click **South** at the top of the page: there it is 6.6 %, up from 2.4 % in June. Late
  deliveries and complaints come from the same place.
- The cost per delivery stays at about $5.45. So it is not a general problem, and not a question of money.

Lena does not need a meeting about “delivery quality”. She needs to call the team in the South and ask what happened in October. This is the reason to split
a number: **the average hides the place where the problem is.**

## 8. Afterwards

- **Somebody wants another number?** Ask what they would do with it. Then add it to the Catalog, not only to one report.
- **The promise changes to 75 minutes?** Open the metric and click **New version**. The reports keep the old version until their owner changes it, so nothing changes in secret.
- **Refresh a number you trust**: a closed month can be saved as a **reference figure** of the metric. Dixi recalculates it every night. See
  [metrics-catalog.md](metrics-catalog.md).

## When something goes wrong

| What you see | What to do |
|---|---|
| **No models available** in **New metric** | Step 4.1 is missing: create the model first |
| “SUM requires a [Field]” | Conditions do not go into the formula. Add them under **Scope** |
| Publishing is blocked because a metric is calculated differently | Compare the two definitions. Correct the report, or make a new version of the metric |

## An answer you can paste

```text
===== FILE: spec.json =====
{
  "title": "Do we keep our delivery promise",
  "period": { "window": "all", "until": "now", "history": true, "compare": "none" },
  "suggest": { "times": ["07:00"], "on": "daily" },
  "queries": [
    { "label": "main", "connection": "dixi", "file": "queries/main.sql", "time": "order_date" },
    { "label": "delivered", "connection": "dixi", "file": "queries/delivered.sql", "time": "order_date" }
  ],
  "model": {
    "scope": ["Orders the customer cancelled are left out"],
    "columns": {
      "order_date": { "label": "Date" },
      "area": { "label": "Area", "use": "filter" },
      "orders_to_deliver": { "label": "Orders to deliver" },
      "on_time_deliveries": { "label": "On-time deliveries" },
      "delivered": { "label": "Delivered orders" },
      "delivery_cost": { "label": "Delivery cost" },
      "complaints": { "label": "Complaints" }
    },
    "metrics": [
      {
        "id": "on_time_rate",
        "name": "On-time rate",
        "formula": "SUM([on_time_deliveries]) / SUM([orders_to_deliver])",
        "format": "pct",
        "good": "up",
        "desc": "Of all orders to deliver, the share that arrived within the promised 60 minutes. A failed delivery counts as not on time."
      },
      {
        "id": "cost_per_delivery",
        "name": "Cost per delivery",
        "formula": "SUM([delivery_cost]) / SUM([delivered])",
        "format": "money",
        "good": "down",
        "desc": "What one delivered order costs us to bring"
      },
      {
        "id": "complaint_rate",
        "name": "Complaint rate",
        "formula": "SUM([complaints]) / SUM([delivered])",
        "format": "pct",
        "good": "down",
        "desc": "Share of delivered orders with a complaint"
      },
      {
        "id": "orders_to_deliver",
        "name": "Orders to deliver",
        "formula": "SUM([orders_to_deliver])",
        "format": "number",
        "desc": "Orders that should have reached a customer"
      }
    ]
  },
  "page": {
    "subtitle": "Harbor Lane Market · home delivery",
    "currency": "USD",
    "filters": ["area"],
    "blocks": [
      { "chart": "kpi", "metric": "on_time_rate", "query": "main", "grain": "month", "compare": "previous" },
      { "chart": "kpi", "metric": "cost_per_delivery", "query": "delivered", "grain": "month", "compare": "previous" },
      { "chart": "kpi", "metric": "complaint_rate", "query": "delivered", "grain": "month", "compare": "previous" },
      {
        "chart": "line",
        "metric": "on_time_rate",
        "query": "main",
        "by": "order_date",
        "grain": "month",
        "split": "area",
        "title": "On-time rate per month: which area breaks the promise?"
      },
      {
        "chart": "table",
        "metrics": ["orders_to_deliver", "on_time_rate"],
        "query": "main",
        "by": ["area"],
        "grain": "month",
        "period": "latest"
      },
      {
        "chart": "table",
        "metrics": ["cost_per_delivery", "complaint_rate"],
        "query": "delivered",
        "by": ["area"],
        "grain": "month",
        "period": "latest"
      }
    ]
  }
}
===== FILE: queries/main.sql =====
SELECT order_date, area,
       COUNT(delivery_id) AS orders_to_deliver,
       COUNT(CASE WHEN status = 'delivered' AND minutes_taken <= 60 THEN delivery_id END) AS on_time_deliveries
FROM "deliveries"
WHERE status NOT IN ('cancelled')
  AND "order_date" >= '{{from_date}}' AND "order_date" < '{{to_date}}'
GROUP BY order_date, area
ORDER BY order_date, area
===== FILE: queries/delivered.sql =====
SELECT order_date, area,
       COUNT(delivery_id) AS delivered,
       SUM(delivery_cost) AS delivery_cost,
       SUM(complaint) AS complaints
FROM "deliveries"
WHERE status IN ('delivered')
  AND "order_date" >= '{{from_date}}' AND "order_date" < '{{to_date}}'
GROUP BY order_date, area
ORDER BY order_date, area
===== END =====
```
