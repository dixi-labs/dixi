# Add row-level security to a report

Turn on row-level security (RLS) for a report that is already in use, so that each person sees only their own rows.

Today everyone who opens the report sees everything. From now on each regional manager should see only their own region. The link
stays the same, and nobody needs a second report.

**You learn:** which table says who sees which rows and how to fill it in, how to keep it in your database, how to change the report, and what to check before and
after.

**You need:** to be an admin (for the table) and the owner of the report. For the practice run below: the sample data and
[row-access.csv](files/row-access.csv).

![One link, two people: Finance sees $15.0M and nine stores, Ana sees $5.10M and three stores](img/rows-two-people.png)

---

## How it fits together

Three things decide what a person sees. All three have to be there:

| What | Where | If it is missing |
|---|---|---|
| **May open the report** | The report → **Sharing** | The person cannot open it |
| **Which rows are theirs** | A table: one row for each person and region | The report opens and is empty |
| **Which column holds the region** | In the report itself: the `rls` block, which the AI writes | Everyone sees all rows |

Dixi removes the other rows **before** the page leaves the server. They are not hidden in the page, they are not in it.

**Do the steps in this order: first the table, then the report.** The new version applies from the moment you publish it. Whoever has no row
at that moment sees an empty report.

> **This works for reports that Dixi refreshes.** A finished HTML page that somebody uploaded cannot be split by person, because Dixi does not
> know its rows. Build it again first: [move-a-report.md](move-a-report.md).

## Follow along with the sample data

Skip this part if you want to change your own report right away.

1. In the **Library**, click **Load samples**. This adds the table `sample_sales`: nine stores in three regions, two years.
2. Click **Library → ＋ Add → Build with AI → New report** and paste this under **What should the report show?**

   ```text
   Store sales of Harbor Lane Market: total revenue and total orders, revenue by month,
   and a table of stores with revenue and orders. The amounts are in US dollars and final.
   The figures and the table cover all months together ("period": "all"), without a comparison.
   ```
3. Report name *Store sales*, connection **Dixi tables**, table `sample_sales`, period **All dates**, **No comparison**. Click **Generate brief**.
4. Give the brief to any AI chat, or paste [the first answer at the end of this page](#the-report-before) and click **Check and preview**. Then publish
   the draft.
5. In the panel of the report, open **Sharing** and add the seven people of `row-access.csv` as **Viewer**.

Everybody now sees **$15.0M** and nine stores. That is the starting point.

---

## 1. Decide by which column, and who gets what

Answer three questions before you open Dixi:

- **By what do you limit?** One word, for example `region`. Dixi calls it the **dimension**. Use the same word in the table and in every report.
- **Does the data have a column for it?** Every number in the report has to know its region. A table without a region column, such as a list of
  targets, needs one first.
- **Who sees everything?** Usually Finance and the management. They get a `*`.

Admins and the owner of the report always see every row, whatever the table says.

## 2. Fill in the table

One row says: *this person may see this value*. This is the whole table for the example:

| email | dimension | value | valid_to | note |
|---|---|---|---|---|
| ana.reyes@harborlane.example | region | North | | Regional manager |
| ben.ortiz@harborlane.example | region | South | | Regional manager |
| carla.lind@harborlane.example | region | Central | | Regional manager |
| dan.frost@harborlane.example | region | North | | Two regions, so two rows |
| dan.frost@harborlane.example | region | Central | | Two regions, so two rows |
| finance@harborlane.example | region | * | | Sees every region |
| eva.stone@harborlane.example | region | south | | Second manager in the South |
| omar.haddad@harborlane.example | region | North | 2026-11-30 | Changed to another team |

What to write in each column:

| Column | Needed | What to write | Watch out |
|---|---|---|---|
| `email` | Yes | The address the person **signs in to Dixi** with | One person per row. A group cannot be used in a database table |
| `dimension` | Yes | The word from step 1, here `region` | The same word in every row |
| `value` | Yes | **One** value, written like in the report's data. `*` means everything | `North, South` in one cell does not work: write two rows |
| `valid_to` | No | The last day of access. Empty means no end | Dixi does not read this column. The query in step 4 does |
| `note` | No | Why the person has this row | For you, a year from now |

For somebody outside your company, always set `valid_to`. In rows that you type in or upload under **Access → Row rules** Dixi insists on an end date for them. In rows from a database it does not.

Rows add up: more rows show more. To take access away, remove the row or set `valid_to`.

One row in the example has a mistake. Leave it in for now: step 5 shows how Dixi finds it.

## 3. Choose where the table lives

| Where | Choose it when | What to do |
|---|---|---|
| **In your database** | People change often, or HR already has the list | Continue here |
| **In Dixi, as an uploaded file** | You have no database, or you want to practice | [Skip to the file](#no-database-keep-the-table-in-dixi) |
| **Typed in** | There are only a few people | **Access → Row rules → ＋ Add row rule**, then go on with step 5 |

### In your database

Create the table and add the rows. This is PostgreSQL; other databases differ only in details:

```sql
CREATE TABLE row_access (
  email      varchar(200) NOT NULL,
  dimension  varchar(40)  NOT NULL,
  value      varchar(120) NOT NULL,
  valid_to   date,
  note       varchar(200),
  PRIMARY KEY (email, dimension, value)
);

INSERT INTO row_access (email, dimension, value, valid_to, note) VALUES
  ('ana.reyes@harborlane.example',   'region', 'North',   NULL,         'Regional manager'),
  ('ben.ortiz@harborlane.example',   'region', 'South',   NULL,         'Regional manager'),
  ('carla.lind@harborlane.example',  'region', 'Central', NULL,         'Regional manager'),
  ('dan.frost@harborlane.example',   'region', 'North',   NULL,         'Two regions, so two rows'),
  ('dan.frost@harborlane.example',   'region', 'Central', NULL,         'Two regions, so two rows'),
  ('finance@harborlane.example',     'region', '*',       NULL,         'Sees every region'),
  ('eva.stone@harborlane.example',   'region', 'south',   NULL,         'Second manager in the South'),
  ('omar.haddad@harborlane.example', 'region', 'North',   '2026-11-30', 'Changed to another team');
```

The primary key prevents the same row twice. Then give Dixi an account that can **only read this one table**:

```sql
CREATE USER dixi_reader WITH PASSWORD '…';
GRANT SELECT ON row_access TO dixi_reader;
```

Add the database under **Data → Connections** with this account: see [connect-your-data.md](connect-your-data.md).

**Whoever can change this table decides who sees what.** Give the right to change it to one or two people, not to everybody who works with the database.

Does HR already have a list with each person's region? Then do not copy it. Create a view with the same three columns instead:
[data-scopes.md](data-scopes.md#from-your-own-database).

### No database? Keep the table in Dixi

1. **Data entry → + New → Upload file**. Name: *Row access*. Choose [row-access.csv](files/row-access.csv) as the sample file.
2. Set **Write mode** to **Replace**, so that each upload is the whole list. Set the type of `valid_to` to **DATE**. Click **Save**.
3. **Add data**, choose the same file, click **Submit 8 rows**.

![The file is checked: eight rows, one of them with an end date](img/rows-table.png)

Leave **Who can upload** empty. Then only admins can change the list.

## 4. Let Dixi read the table every day

Open **Access → Row rules → Import / export** and click **Set up** under **Database sync**.

1. **Connection:** your database. For the uploaded file: **Dixi tables**.
2. **Query:**

   ```sql
   SELECT LOWER(TRIM(email)) AS email, dimension, value
   FROM   row_access
   WHERE  valid_to IS NULL OR valid_to >= CURRENT_DATE
   ```

   SQL Server has no `CURRENT_DATE`: write `CAST(GETDATE() AS date)`.
3. Click **Test query**. It must say **7 rows for 6 users**. Omar is missing on purpose: his access ended in November.
4. Click **Save**, then **Sync now**.

![The query, and the result of the test: 7 rows for 6 users](img/rows-sync.png)

From now on Dixi copies the table once a day at the time you set. Opening a report does not ask your database. If the database does not answer, the last
copy stays in force. If suddenly more than half of the rows are gone, Dixi changes nothing and asks you first.

## 5. Find the spelling mistake

**Dimensions** shows a small number. Open it and click **region**:

![Dimensions: the value south was given to a person, but no report has it](img/rows-mistake.png)

The data says `South`, Eva's row says `south`. Upper and lower case count, so Eva would see nothing. Correct it **in the table**, not in Dixi, because the next sync would bring
the old value back:

```sql
UPDATE row_access SET value = 'South' WHERE email = 'eva.stone@harborlane.example';
```

(With a file: correct the cell and upload the file again.) Then click **Sync now**. The number disappears.

> Dixi compares with the values it finds in reports that are limited by region. The sample report already is. If yours is the first
> one, this check starts after you publish it in step 7. Look here again then.

## 6. Ask the AI to change the report

**Library → ＋ Add → Build with AI → Change a report**, choose the report and describe the change. Three sentences are enough:

```text
Each regional manager must see only the stores of their own region.
The region of a store is in the column region of the table sample_sales.
Return the region in every query, and leave no total over all regions in the report.
```

![Build with AI, Change a report: the request in three sentences](img/rows-change.png)

- The **first** sentence is the reason. It makes the AI add the `rls` block.
- The **second** says where the region is, so that the AI does not guess.
- The **third** prevents the usual mistake. If the SQL adds up the whole company, there is one number and no region: Dixi has nothing left to
  split. The page adds up the rows that each person receives.

**Generate brief**, give it to the AI, and paste the answer. For the sample: [the second answer](#the-report-after).

This is what changes in the report, in one query and in `spec.json`:

```sql
SELECT month, region,             -- new: the region is in every row
       SUM(revenue) AS revenue,
       SUM(orders)  AS orders
FROM   sample_sales
GROUP  BY month, region           -- new: one row per month and region
```

```json
"rls": { "dimension": "region", "datasets": { "months": "region", "stores": "region" } }
```

`datasets` lists **every** query of the report with its region column. Dixi refuses a report in which a query is missing. If everybody may see
a query in full, for example the targets of the whole company, it goes into `"public": ["targets"]` instead.

## 7. Compare, then publish

Open **Library → Drafts** and click **Publish**. Read two places before you confirm:

![The Publish dialog: Row-level security from off to by region, and No number changed](img/rows-publish.png)

- **Row-level security** changes from **off** to **by region**. If this line is missing, stop: the AI left out the block.
- **No number changed.** You see all rows, so your totals must be the same as before. If a number is different, the new query counts something
  else. Ask the AI to correct it.

Click **Publish**.

## 8. Check it like the reader

Open **Access → People & groups** and click Ana.

![Ana sees 24 of 72 rows by month and 72 of 216 rows by store](img/rows-check.png)

Click **Open as this person**. This is the page Ana receives:

| Person | Revenue | Stores |
|---|---|---|
| Ana, North | $5.10M | 3 |
| Ben, South | $5.00M | 3 |
| Carla, Central | $4.90M | 3 |
| Dan, North and Central | $9.99M | 6 |
| Finance, all | $15.0M | 9 |
| Omar, ended | No data | 0 |

North, South and Central add up to $15.0M. **Do this sum for your own report too:** if it falls short, a region belongs to nobody, or rows have no region at all.

Then open **Sharing** in the panel of the report. It names everybody who can open the report but would see nothing:

![The Sharing tab: two past dates have to be refreshed, and Omar has no rule](img/rows-sharing.png)

Omar left the team, so remove him from the list. Anyone else in this box is waiting for a row in your table.

## What changes for your readers

Tell them before you publish. Otherwise the first question is why the numbers are smaller.

| What | After publishing |
|---|---|
| **The link** | Stays the same. A label at the bottom says **Your data: region North**, also in print |
| **Past dates**, if the report keeps them (**Snapshots**) | Limited people cannot open dates from before the change. **Sharing** lists them. Refresh them once: **Refresh → Multiple past dates**, and tick **Also replace existing versions** |
| **Share links** you created before | Stop working. Create new ones. Each new link shows the regions you choose for it |
| **Scheduled emails** | Contain the link, no longer a file |
| **Files** somebody saved earlier | Still contain all numbers. Dixi cannot take them back |

## Common problems

| What you see | Why, and what to do |
|---|---|
| Somebody sees an empty report | No row, a row that has ended, or a value written differently. Open the person in **Access → People & groups** to see which |
| Everybody sees everything | The published version has no `rls` block. Repeat step 6 and read the **Row-level security** line in step 7 |
| You see everything, and it should be limited | You are an admin or the owner. Use **Open as this person** |
| **… is not in rls.datasets or rls.public** when you paste the answer | The AI forgot a query. Send it the message, Dixi has already written it |
| The query of the sync returns 0 rows | The table is empty, or every `valid_to` is in the past. Dixi keeps the last copy |
| A person changed region and still sees the old one | The sync runs once a day. Click **Sync now** |
| You want to go back | The report → **History → Use this version**. Dixi warns you first: everybody then sees all rows again |

More than one limit (region **and** category), stores that belong to regions, and rows from an HR system: [data-scopes.md](data-scopes.md).

---

## Answers you can paste

### The report before

```text
===== FILE: spec.json =====
{
  "title": "Store sales",
  "period": { "window": "all", "until": "now", "history": true, "compare": "none" },
  "suggest": { "times": ["07:00"], "on": "daily" },
  "queries": [
    { "label": "months", "connection": "dixi", "file": "queries/months.sql", "time": "month" },
    { "label": "stores", "connection": "dixi", "file": "queries/stores.sql", "time": "month" }
  ],
  "model": {
    "scope": ["All stores and categories of the sample table"],
    "columns": {
      "month": { "label": "Month", "use": "breakdown" },
      "store": { "label": "Store", "use": "breakdown" },
      "revenue": { "label": "Revenue" },
      "orders": { "label": "Orders" }
    },
    "metrics": [
      { "id": "revenue", "name": "Revenue", "formula": "SUM([revenue])", "format": "money", "good": "up", "desc": "Sum of revenue" },
      { "id": "orders", "name": "Orders", "formula": "SUM([orders])", "format": "number", "good": "up", "desc": "Sum of orders" }
    ]
  },
  "page": {
    "subtitle": "Harbor Lane Market",
    "currency": "USD",
    "blocks": [
      { "chart": "kpi", "metric": "revenue", "query": "months", "period": "all" },
      { "chart": "kpi", "metric": "orders", "query": "months", "period": "all" },
      { "chart": "line", "metric": "revenue", "query": "months", "by": "month" },
      { "chart": "table", "metrics": ["revenue", "orders"], "query": "stores", "by": ["store"], "period": "all" }
    ]
  }
}
===== FILE: queries/months.sql =====
SELECT month,
       SUM(revenue) AS revenue,
       SUM(orders)  AS orders,
       MIN(date(MAX(month), '+1 month', '-1 day'), date('now')) AS data_until
FROM "sample_sales"
WHERE "month" >= '{{from_date}}' AND "month" < '{{to_date}}'
GROUP BY month
ORDER BY month
===== FILE: queries/stores.sql =====
SELECT month, store,
       SUM(revenue) AS revenue,
       SUM(orders)  AS orders,
       MIN(date(MAX(month), '+1 month', '-1 day'), date('now')) AS data_until
FROM "sample_sales"
WHERE "month" >= '{{from_date}}' AND "month" < '{{to_date}}'
GROUP BY month, store
ORDER BY month, store
===== END =====
```

### The report after

```text
===== FILE: spec.json =====
{
  "title": "Store sales",
  "period": { "window": "all", "until": "now", "history": true, "compare": "none" },
  "suggest": { "times": ["07:00"], "on": "daily" },
  "queries": [
    { "label": "months", "connection": "dixi", "file": "queries/months.sql", "time": "month" },
    { "label": "stores", "connection": "dixi", "file": "queries/stores.sql", "time": "month" }
  ],
  "rls": { "dimension": "region", "datasets": { "months": "region", "stores": "region" } },
  "model": {
    "scope": ["All stores and categories of the sample table"],
    "columns": {
      "month": { "label": "Month", "use": "breakdown" },
      "store": { "label": "Store", "use": "breakdown" },
      "region": { "label": "Region", "use": "filter" },
      "revenue": { "label": "Revenue" },
      "orders": { "label": "Orders" }
    },
    "metrics": [
      { "id": "revenue", "name": "Revenue", "formula": "SUM([revenue])", "format": "money", "good": "up", "desc": "Sum of revenue" },
      { "id": "orders", "name": "Orders", "formula": "SUM([orders])", "format": "number", "good": "up", "desc": "Sum of orders" }
    ]
  },
  "page": {
    "subtitle": "Harbor Lane Market",
    "currency": "USD",
    "blocks": [
      { "chart": "kpi", "metric": "revenue", "query": "months", "period": "all" },
      { "chart": "kpi", "metric": "orders", "query": "months", "period": "all" },
      { "chart": "line", "metric": "revenue", "query": "months", "by": "month" },
      { "chart": "table", "metrics": ["revenue", "orders"], "query": "stores", "by": ["store"], "period": "all" }
    ]
  }
}
===== FILE: queries/months.sql =====
SELECT month, region,
       SUM(revenue) AS revenue,
       SUM(orders)  AS orders,
       MIN(date(MAX(month), '+1 month', '-1 day'), date('now')) AS data_until
FROM "sample_sales"
WHERE "month" >= '{{from_date}}' AND "month" < '{{to_date}}'
GROUP BY month, region
ORDER BY month
===== FILE: queries/stores.sql =====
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
