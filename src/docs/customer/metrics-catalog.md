# Define metrics for everyone

Agree on one definition of revenue, cost or margin, and use it in every report.

**For** admins, department owners and report editors. Dixi does not call any AI for these functions: they rely only on
your definitions, the SQL of your reports, and row counts.

## 1. Company metrics and department metrics

**Data → Catalog → Metrics.** A metric is a name, a meaning and a formula.

![The metrics of a company: three are certified, one is still a draft](img/metrics.png)

| | Company | Department |
|---|---|---|
| Example | `net_revenue` | `marketing.cac` |
| Certified by | An admin | An owner of the department, or an admin |
| Available to | Everyone who builds reports | Everyone, under its full name |

Add departments and their owners under **Catalog → Departments** (admins).

**A department cannot redefine a company metric**, even under another name. Dixi compares names, alternative names (with or
without accents) and the calculation itself. A department can:

- use the company metric;
- build on it: `[net_revenue] / [marketing.campaigns]`, which follows any change to the company metric;
- keep a variant under its own name and state the difference, for example “Excludes closed stores”.

Two departments with the same calculation are listed under **Review**. An admin can click **Promote to company metric**.

## 2. Three ways to write a formula

| | Example | Supported by Dixi |
|---|---|---|
| Explore model | `SUM([Net sales]) / SUM([Orders])` | Calculation, SQL generation, comparison with reports |
| From other metrics | `[net_revenue] / [orders]` | Same as above |
| SQL expression | `SUM(fact_sales.net_amount)` | Comparison with reports |

**Scope** contains the conditions, for example “Status is completed”.

## 3. Draft, certified, new version

Everyone who can edit a report may propose a metric: **Catalog → Metrics → ＋ New metric**. It remains a draft until it is certified. A certified version is never
edited: each change creates a new version. Reports keep the version they were built with, and their owners are informed when a
newer version exists.

![One metric: its meaning, formula, reference figures and certified version](img/metric-figures.png)

## 4. Metric descriptions in a report

A report package contains a `model` block in `spec.json`: the meaning of each number, its formula, the rows counted, the basis
of comparison and the charts that show it. Your AI writes this block; for reports created with **Make report draft**, it is
generated automatically. For an older report, open **Data → Catalog** and click **Copy AI request for metric definitions**.

Readers see the description through the ⓘ of a number and under “Metric definitions”. Table names and SQL are not shown to
them. People who can edit the report see both in the **Data** tab, along with any difference between the description and the
SQL. The SQL is what runs.

## 5. Automatic checks

**Before Publish.** The dialog lists changes since the last version, repeated rows, totals that should be equal but are
not, tables joined in two different ways, and numbers that differ from the catalog.

- New columns that may contain personal data must be confirmed with a checkbox.
- Publishing is blocked if a number has the name of a certified company metric, or is linked to a certified metric, but is
  calculated differently. Correct the report or, as an admin, enter a reason. The reason is recorded in **Catalog → Review**.

**After each refresh.** Nothing is shown when all checks pass. Otherwise the report is marked **Check figures**, its Data tab
describes the issue, and Health lists it (with an alert, if alerts are enabled):

| Check | Threshold |
|---|---|
| Significantly fewer rows, or a significantly smaller total | Below 60% of the lowest of the last 5 runs, after at least 3 runs |
| A finished month changed | By more than 0.5% since the previous run |
| Rows without a region, store or other dimension value | More than 50% above the previous run |
| Two totals differ | By more than the tolerance of the report (0.5% unless set) |

**Accept** (report owner, with a reason) dismisses a difference. The difference is shown again if it grows by 50%.

The counts are made while a query runs; these checks send no additional queries to the source. Queries with more than 200,000
result rows and packages with `.mjs` scripts are not checked.

## 6. Where a table is used

**Catalog → Tables.** Before you change a table or a column, find it here to see the reports, charts and models that read it.
The reports you can edit are listed; the others are only counted.

## 7. Import from dbt

If your team describes its tables and metrics in dbt, you do not need to type them again. An admin opens **Data → Catalog** and
clicks **Import from dbt** on the tab **Metrics** or **Tables**. Dixi reads files that dbt has written. It does not run dbt and
does not connect to it.

| File | |
|---|---|
| `manifest.json` | Required. In the folder `target` of the project, written by `dbt build`, `dbt compile` or `dbt parse` |
| `catalog.json` | Optional. Adds column types. Written by `dbt docs generate` |
| `semantic_manifest.json` | Optional. Only needed when `manifest.json` contains no metrics |

Use the files of your production target, so that the names of databases and schemas are the ones your reports read. Your browser
reads the files and sends only the names, descriptions, tests and metrics. The SQL of the dbt models is not sent.

**Versions.** Dixi reads manifest versions 10, 11 and 12 (dbt 1.6 and later). A newer version is read with a notice. For
versions 7 to 9 (dbt 1.3 to 1.5) the tables are read and the metrics are not imported. Earlier versions are refused.

**You see the changes first.** Dixi lists what is new, changed or removed since the last import, and what it cannot import with the
reason. Nothing is stored until you click **Import**.

**Tables.** Descriptions of tables and columns are shown in three places:

- in **Catalog → Tables**;
- as suggestions when somebody creates an Explore model on the table, together with the joins that dbt tests with `relationships`
  and the keys that it tests with `unique`;
- in the text that the AI of report authors receives. Everybody who can edit a report can therefore read these descriptions.
  Readers of reports do not see them.

Dixi recognizes a table when the name in the report or model includes its schema, for example `main.sales`. A name without a schema
could be another table and gets no description. The connection must also be of the kind of database the project was built for, and
the database name must agree where the connection has one. If two connections read tables of the same name and only one of them is the
table of dbt, **Catalog → Tables** shows no description. Tests with a `where` condition are not used.

Under **Described in dbt, not used here yet**, an editor sees only the tables that a connection they may use can read.
A connection without a database (project, catalog) in its settings shows none.

**Metrics become drafts.** A person certifies them; an import never does. Each one shows **From dbt** with its name in dbt. When an
Explore model on the table has the column, the metric is linked to this model and Dixi can calculate it. Otherwise it is an SQL
expression, which Dixi compares with reports.

- If a person wrote or changed the definition in Dixi, both definitions are shown and you choose. Dixi keeps its own unless you
  select the one of dbt.
- If the same calculation on the same table already exists under another name, that metric is used and no second one is created. A
  metric on another kind of database is never the same. For an SQL expression that somebody typed, Dixi does not know the database; if
  you have more than one kind, it asks.
- The name and meaning of a certified metric do not change by themselves. When they changed in dbt, Dixi asks which ones to show, once
  for each change. Until you select dbt, the ones in Dixi stay.
- Two metrics of the project whose labels Dixi reads as the same name, such as "Revenue" and "Revenue ($)", cannot both be imported.
  The second is refused. Give it another label in dbt.
- The rules in section 1 apply: a department cannot redefine a company metric.

**Not imported**, and listed with the reason, because Dixi would not calculate exactly the same number:

- cumulative and conversion metrics;
- filters and expressions in the template language of dbt (`{{ … }}`), offsets to another period, and filled gaps;
- measures with a non-additive dimension, medians and percentiles;
- metrics that are marked as private in dbt (`is_private`);
- a formula longer than 2,000 characters, more than 10 conditions, or a condition longer than 300 characters. Nothing is cut;
- a division on a database that drops the decimals of whole numbers, such as PostgreSQL or SQL Server. Write it as a ratio metric
  or multiply by `1.0` first;
- a metric that is built on one of these.

**The next import** updates what came from dbt and was not changed in Dixi. For a certified metric it adds a new draft version; the
certified version stays in use. A table or metric that is no longer in dbt is marked **No longer in dbt**. It is not deleted.

Limits: 400 MB for each file, 32 MB for the part that is sent, 5,000 tables and 500 metrics in a project, 10 projects. An import
from a build pipeline is not available.

## 8. Limitations

- Calculations are compared as written. Two formulas that give the same result in different ways are reported as
  different; an admin can publish with a reason.
- After an update to this version, a report that passed before can show "uses a different calculation" when it and the metric differ in
  one of these: a value written with other capitals (`'North'` and `'north'`; a "contains" condition does not look at capitals), or a
  table of the same name in another schema or database. A Databricks model that names no catalog counts as being in the
  catalog of its connection: a report that reads the table from another catalog is different.
- Some SQL dialect constructs cannot be read. In that case Dixi indicates this and makes no comparison.
- Dixi cannot determine whether a definition is correct for your business. Certification serves this purpose.

## 9. Common problems

| What you see | Why, and what to do |
|---|---|
| **Publish** is blocked by a metric | The report calculates a certified metric differently. Correct the report, or as an admin enter a reason |
| Readers see no ⓘ beside a number | The report has no description for it. Open **Data → Catalog** and click **Copy AI request for metric definitions** |
| A certified metric cannot be changed | Certified versions stay as they are. Edit it to make a new version, then certify that |
| A report still uses the old definition | Reports keep the version they were built with. Send a new draft of the report |
| **Check figures** although the numbers are right | A finished month really was corrected, or the business changed. The report owner clicks **Accept** and says why |

## Next

- Compare each refresh with a total you know: [reference-figures.md](reference-figures.md)
- Write down the rules behind the numbers: [handbook.md](handbook.md)
- Offer the fields in Explore: [create-a-model.md](create-a-model.md)
