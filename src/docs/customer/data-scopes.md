# Decide who sees which rows

Set up row-level security (RLS) once, in one table, for every report.

**For** admins. A report with row-level security shows each person only their own rows: a store manager sees one
store, a regional manager sees one region. **Access → Row rules** is a single table that defines row access for every
report and every model that uses the same dimension. Rows are added manually, from an Excel file, from your own
database, or from all three.

Permission to **open** a report is separate and is managed on the report's **Sharing** tab.

Is the report already in use, and does everyone still see everything? [add-row-security.md](add-row-security.md) shows the whole way with an example,
from an empty table in the database to the check that each person sees the right numbers.

![Access, Row rules: two groups see all data, three store managers see one region each](img/scopes.png)

## How a row works

| User or group | Dimension | Allowed values | Until |
|---|---|---|---|
| `ana@example.com` | region | North | |
| group `Finance` | region | `*` (all data) | |
| `auditor@partner.example` | region | North | 2027-03-31 |

- **Dimension** is the name a report uses for the column it limits rows by, for example `region`. It is not
  case-sensitive.
- **Allowed values** must match the report's data: upper and lower case, spaces and accents count. Dixi marks values that
  are not found in any report. Some programs store an accented letter as one character, others as a letter and a separate mark. They look
  the same, and Dixi treats them as the same value.
- **Rows are cumulative.** North from your database and South added manually give access to North and South. To reduce
  access, remove or change the row that grants it.
- **A person without a row sees no data.** Admins and the owners of a report see every row.
- **Editors are limited too.** An editor who does not see every row reads that a refresh failed, not why: the reason and the log can name
  files, columns or values outside their rows. Ask the owner or an admin.
- **Until** is required for people outside your organization (`DIXI_EMAIL_DOMAINS` in `.env`), one year at most. The
  last day is included. Ended rows remain in the list, under the filter **Ended**, and grant no access.
- A row can be limited to one report. Rules defined on a report's Sharing tab are rows of this type.

## Several limits at once

A report can limit rows by several dimensions, for example region **and** category. A person then sees the rows that match
all of them: North and Fresh means Fresh in the North only. Values of one dimension still add up.

A person needs a value in every dimension of the report; **All data** counts as one. If most people should not be limited by
a dimension, open **Dimensions**, select it, and choose **Is not limited by it**. This applies only in reports with several
dimensions, and only to people who have a row in another one. A person without any row still sees nothing.

Use this setting with care: access then depends on a row being present. If you remove the category rows of a buyer, or the
buyer leaves the group that has them, that person sees every category. A row that reaches its end date, or that your database
returns without a value, does not open anything. When you disconnect or change the levels of a dimension, the setting returns to
**Sees no data**.

Combinations that differ per region, such as "Fresh in the North, Dairy in the South", are not possible with two dimensions:
that person would also see Dairy in the North. Use one combined dimension for it, for example `region_category`.

## Models with several fact tables

A model in Explore can show sales, targets and stock side by side. Its row-level security column limits **every** table, each through
the column matched to it (or through a dimension table that its key reaches). If a table has no such column, people with limited
rows see **no figures** from it, and a note says so; the model owner is told when saving. Match the column to give them their own
figures.

## Regions and their stores

Let a lower dimension belong to an upper one, and give people the upper one only:

1. Open **Access → Row rules → Dimensions**, click **store**, and under **Belongs to** select the **Upper dimension** region.
2. Provide the list of stores and their region: paste two columns from Excel, upload a file, or enter a query that returns
   `value` and `parent` and runs once a day.
3. Check the result, then **Save list**.

![The dimension store belongs to region: nine stores in three regions](img/scopes-levels.png)

From then on, `region = North` also covers every store of the North in reports limited by store. A new store only has to be
added to the list. In a report limited by region and store together, a person who also has stores of their own sees only those
stores. Access goes down, not up: a person with one store never sees the total of its region. A store belongs to
one region; a list that contains a store twice with different regions is rejected. A list from the database has the same
protection as the table below.

## From a file

**Access → Row rules → Import / export → Download a template**: an Excel file with the columns `email`, `dimension`, `value`, `report`,
`valid_to`, `note`. Only the first three are needed. Write a group as `group:Finance`.

Dixi checks every row first. If any row contains an error, the whole file is rejected and the rows to correct are listed.
An upload only adds rows; a whole file can be undone under **Uploaded files**.

## From your own database

Recommended for organizations with frequent staff changes: the table follows your HR system automatically.

**1. Create one small view** in your database, with exactly these three columns. Dixi only needs to read this view, not the
HR tables behind it.

```sql
CREATE VIEW v_dixi_scope AS
SELECT LOWER(TRIM(work_email)) AS email,      -- the address people sign in to Dixi with
       'region'                AS dimension,  -- the name the reports use
       region_code             AS value       -- the same spelling as in the reports
FROM   hr.employees
WHERE  status = 'active';
```

No such list in your database yet? [add-row-security.md](add-row-security.md#2-fill-in-the-table) has a table you can create, and what to write in each column.

The sync reads only these three columns. Two things are different from a file: a row is for **one person**, not for a group, and Dixi reads **no end
date**. If access ends on a day, keep that day in your table and leave out ended rows in the query: `WHERE valid_to IS NULL OR valid_to >= CURRENT_DATE`.

For several dimensions, combine them with `UNION ALL`. A person with two regions has two rows. The value `*` grants access to
all data.

**2. Connect it.** Add the database under **Data → Connections** with a read-only account that may select from this view
(see [connect-your-data.md](connect-your-data.md)). Then **Access → Row rules → Import / export → Set up**: choose the connection,
enter `SELECT email, dimension, value FROM v_dixi_scope`, click **Test query**, save, and click **Sync now**.

**3. Daily sync.** Dixi copies the view once a day at the time you choose. Opening a report does not query your database, so
reports open even when the database is unavailable. Rows added manually or from a file are never changed by the sync.

**Protection against a faulty query**

| Event | Dixi's response |
|---|---|
| The view is empty, or returns fewer than half of the rows of the previous sync | Changes nothing, shows “A sync is on hold for review”, and reports it on **Health** (and by Telegram, if alerts are enabled) |
| More than three times as many rows as in the previous sync | Same as above |
| No response from the database | Keeps the last valid copy, retries every 30 minutes up to three times, then reports it |
| A row has no valid address or no value | Skips the row and counts it |

After a genuine change, such as a reorganization, click **Apply changes…**. An empty result is never applied.

> A sync runs once a day. To remove a person's access immediately, disable their sign-in account, or click **Sync now**.

## Checking

- **Access → People & groups**: click a person, or enter an address that is not in the list. You see the reports this person opens, the number of rows in each,
  the values they have, and where those come from. **Open as this person** shows the report exactly as they receive it.
- **Access → Reports**: the column **Would see it empty** counts the people who can open a report and would see nothing in it. Check it before you share.
- **Access → Row rules → Dimensions**: values given to people that exist in no report (usually a spelling mistake), and values in a
  report that are missing from the list of regions and stores.
- A report **→ Sharing → Row-level security**: its own rules, and the people who have access but would see no data.
- **In the report itself**, a person who sees part of the data gets a small label, “Your data: region North”, also on paper,
  so that a partial total is not taken for the company total.
- **History**, at the top right of every tab: every addition, removal, upload and undo, with its author, and the changes made by each sync. Select
  **Row rules** to see only these.

![One person: a store manager sees the North, its three stores, and 216 of 648 rows of the report](img/scopes-person.png)

The table is stored in Dixi's data folder (`rls.sqlite`), is included in every backup, and is not accessible from reports or the
Dashboard Builder. Only admins can open the page.

## Common problems

| What you see | Why, and what to do |
|---|---|
| Somebody opens a report and sees no data | They have access to the report but no row here. Add one, or add their group |
| Their row is there and they still see nothing | The value is written differently from the report's data (another case, an extra space, a missing accent), or the row has ended. **Dimensions** lists values that exist in no report; the filter **Ended** lists ended rows |
| Somebody sees more than you allowed | Rows add up. Another row, a group or `*` gives the rest: open the person in **People & groups** to see each source. Admins and report owners see every row |
| You removed a row and it came back | It comes from your database. Remove it there, or change the query of the sync |
| Dixi asks for an end date | The person is outside your organization. Set **Until**, one year at most |

## Next

- A report in use, step by step: [add-row-security.md](add-row-security.md)
- Who may open a report at all: [share-a-report.md](share-a-report.md)
