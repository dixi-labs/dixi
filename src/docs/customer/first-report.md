# Build your first report

Let an AI write a report from sample data, publish it, and see that one link shows two people different numbers.

You run the sales of Harbor Lane Market, a fictional retailer. Ana manages the North and Ben manages the South. Both need the same
report, and each may see only their own region.

In this guide an AI writes the report, you check and publish it, and Ana and Ben open the same link:

| Who opens the link | Revenue | Orders | Stores |
|---|---|---|---|
| You (admin) | $15.0M | 692K | 9 |
| Ana (North) | $5.10M | 236K | 3 |
| Ben (South) | $5.00M | 232K | 3 |

Dixi removes the other rows on the server, before it sends the page. Ana cannot find Ben's numbers in the source of the page,
because they are not there.

You have never made a report at all? Read [where-to-start.md](where-to-start.md) first: it begins with the question, not with the page.

**You need:** Dixi running, with you signed in as an admin (see [quick-start.md](quick-start.md) or [install.md](install.md)),
and any AI chat, such as ChatGPT, Gemini or Claude. A free one is enough. You do not need a database.

---

## 1. Load the sample data

In the **Library**, in the **Get started** card, click **Load samples**.

Dixi adds four sample reports and a table named `sample_sales`: two years of monthly sales for 9 stores in 3 regions. Open a
sample report to see what a finished one looks like. To look at the sales yourself, open **Explore**: the model
**Harbor Lane sales** is ready.

![The Get started card in the Library, with the Load samples button](img/first-report-start.png)

## 2. Describe the report

1. Click **Library → ＋ Add → Build with AI**, then **Start** under **Use any AI chat**.
2. Paste this under **What should the report show?**

   ```text
   Sales of Harbor Lane Market by region, for the regional managers: revenue, orders and
   average order value; revenue by month; and a table of stores with revenue and orders.
   The amounts are in US dollars and final: add up revenue and orders as they are.
   The three figures at the top and the table cover all months together ("period": "all"),
   without a comparison.

   Each regional manager must see only their own region.
   ```
3. Click **Next: choose the data** and fill in the table below.

| Field | Value |
|---|---|
| Report name | Regional sales |
| Connection | Dixi tables |
| Main table | `sample_sales` |
| Period | All dates |
| Compared with | No comparison |

Then click **Generate brief**.

![Build with AI: the description and the data are filled in](img/first-report-describe.png)

The last sentence of the request is what makes this report different for each reader. The brief tells the AI how to declare it: a
small `rls` block in the report that says *limit the rows by the column `region`*. The AI does not decide who sees which region. You do,
in step 5.

From January 2027 a yellow message says that the newest month ended some time ago. This is expected: the sample data ends in
December 2026.

## 3. Let the AI write it

1. Click **Copy and open ChatGPT** (or Gemini, or Claude), paste the brief into the chat and send it. The brief holds the names of
   the table and its columns and the rules of a Dixi report. It holds no rows of data.
2. If the AI asks a question first, answer it in the chat. For this sample, “use the columns as they are” is enough.
3. Copy the reply with the **Copy** button below it. Do not select the text with the mouse.
4. Back in Dixi, paste it under **4 · Paste the answer** and click **Check and preview**.

Dixi checks the files, runs the query and shows the preview. If something is wrong, Dixi says what, and **writes the message to send
back to the AI**. To change something you do not like, describe it under **Requested change** and take the new request to the same chat.

![The preview inside the dialog: three figures and the first chart](img/first-report-preview.png)

> No AI at hand, or do you want exactly the numbers of this guide? Paste [the answer at the end of this page](#an-answer-you-can-paste).

## 4. Check it, then publish

Nobody but you has seen the report so far. Look at the numbers first: the total revenue should be **$15.0M**.

1. Close the dialog. In the **Library**, open **Drafts** and click **Publish** next to *Regional sales*.
2. Read the dates the report will cover, select **I confirm that this report should cover these dates**, and click **Publish**.

Leave **Refresh every day at 07:00** selected. From now on Dixi runs the query every morning by itself. The AI is no longer involved.

![The Publish dialog: why, what it reads, the dates and the daily refresh](img/first-report-publish.png)

The list may mark the report as behind. It compares the last date in the data with today, and the sample data has stopped.

## 5. Decide who sees what

In the message that follows **Publish**, click **Share**. Later, choose **⋯ → Manage** on the report's row, then **Sharing**.

> Look for the **Row-level security** card first. If it is missing, the AI left out the `rls` block, and everyone you add would see all
> rows. Do not share the report yet: see [Common problems](#common-problems).

1. Under **Report access**, add `ana@example.com` as **Viewer**, then `ben@example.com`. If your people sign in under another address
   (`DIXI_BASIC_DOMAIN` in `.env`), use that one.
2. Dixi now warns that two viewers have no rule and will see no data. A person without a rule sees nothing, not everything.
3. Under **Row-level security**, search for Ana, select **North** and click **+ Add**. Do the same for Ben with **South**.

Changes are saved as you make them.

![The Sharing tab: Ana is limited to North, Ben to South](img/first-report-sharing.png)

## 6. Open it as Ana, then as Ben

Click the eye next to Ana's rule. Dixi answers: *ana@example.com sees 72 / 216 rows of main · region: North*.

Click **Open as this person**. The page shows $5.10M and three stores, and a label at the bottom left says **Your data: region North**,
so that nobody takes a partial total for the company total. Close it and do the same for Ben: $5.00M, three other stores.

![One link on two phones: Ana sees $5.10M for the North, Ben sees $5.00M for the South](img/first-report-two-people.png)

This is the page that Ana and Ben receive. **Copy report link** gives you the one address to send to both.

### With real accounts

To see it from the other side, create the two accounts. On the computer that runs Dixi, in the folder with `docker-compose.yml`:

```bash
docker compose run --rm --no-deps caddy caddy hash-password --plaintext 'a-password-for-ana'
```

Add a line with the name and the result to `deploy/users.caddy` (`ana $2a$14$…`), do the same for `ben`, then run
`docker compose restart caddy`. Open the report link in a private browser window and sign in as `ana`. With single sign-on you skip
this step: people use the account they already have.

---

## Now with your own data

| Next step | Guide |
|---|---|
| Connect your database, a Google Sheet or an Excel file, with a read-only account | [connect-your-data.md](connect-your-data.md) |
| Give access once for all reports, from an Excel file or your HR system, instead of one rule at a time | [data-scopes.md](data-scopes.md) |
| Limit a report that people already use, with a table in your own database | [add-row-security.md](add-row-security.md) |
| Agree on one definition of revenue for every report | [metrics-catalog.md](metrics-catalog.md) |
| Rebuild a Power BI, Tableau or Excel report and compare the old numbers with the new ones | [move-a-report.md](move-a-report.md) |

If you build reports often, connect the AI once: **Library → ＋ Add → Build with AI → How to connect**. It then reads your tables and sends the draft
to Dixi, without copying and pasting. An AI that runs in the cloud must be able to reach your Dixi address, so this does not work with
`localhost`.

## Common problems

| What you see | What to do |
|---|---|
| **No files found in this answer** | The reply was copied without the lines `===== FILE: … =====`. Use the **Copy** button of the chat. |
| **The answer is cut off** | Enter “Continue exactly where you stopped” in the chat, then paste both parts, in order. |
| No **Row-level security** card under **Sharing** | The AI left out the `rls` block, so the report shows all rows to everyone who can open it. Ask for the block: **Library → ＋ Add → Build with AI → Change a report**, and enter “Each regional manager must see only their own region”. Publish the new draft, then share. |
| Ana sees a page without data | She has access but no rule, or the value does not match the data. Regions are written `North`, `Central` and `South`. |
| Your numbers differ from this guide | The AI may show the latest month only. Compare the period under each number, or paste the answer below. |

## An answer you can paste

Dixi accepts this text in step 3 as it is. It is also a good example of how small a report is: one query, five blocks, no HTML.

```text
===== FILE: spec.json =====
{
  "title": "Regional sales",
  "period": { "window": "all", "until": "now", "history": true, "compare": "none" },
  "suggest": { "times": ["07:00"], "on": "daily" },
  "queries": [
    { "label": "main", "connection": "dixi", "file": "queries/main.sql", "time": "month" }
  ],
  "rls": { "dimension": "region", "datasets": { "main": "region" } },
  "model": {
    "scope": ["All stores and categories of the sample table"],
    "columns": {
      "month": { "label": "Month", "use": "breakdown" },
      "region": { "label": "Region", "desc": "Sales region of the store", "use": "filter" },
      "store": { "label": "Store", "use": "breakdown" },
      "revenue": { "label": "Revenue" },
      "orders": { "label": "Orders" }
    },
    "metrics": [
      { "id": "revenue", "name": "Revenue", "formula": "SUM([revenue])", "format": "money", "good": "up", "desc": "Sum of revenue" },
      { "id": "orders", "name": "Orders", "formula": "SUM([orders])", "format": "number", "good": "up", "desc": "Sum of orders" },
      { "id": "aov", "name": "Average order value", "formula": "SUM([revenue]) / SUM([orders])", "format": "money", "good": "up", "desc": "Revenue per order" }
    ]
  },
  "page": {
    "subtitle": "Harbor Lane Market",
    "currency": "USD",
    "filters": ["region", "store"],
    "blocks": [
      { "chart": "kpi", "metric": "revenue", "query": "main", "period": "all" },
      { "chart": "kpi", "metric": "orders", "query": "main", "period": "all" },
      { "chart": "kpi", "metric": "aov", "query": "main", "period": "all" },
      { "chart": "line", "metric": "revenue", "query": "main", "by": "month" },
      { "chart": "table", "metrics": ["revenue", "orders", "aov"], "query": "main", "by": ["store", "region"], "period": "all" }
    ]
  }
}
===== FILE: queries/main.sql =====
SELECT month, region, store,
       SUM(revenue) AS revenue,
       SUM(orders)  AS orders,
       MIN(date(MAX(month), '+1 month', '-1 day'), date('now')) AS data_until
FROM "sample_sales"
WHERE "month" >= '{{from_date}}' AND "month" < '{{to_date}}'
GROUP BY month, region, store
ORDER BY month, region, store
===== END =====
```
