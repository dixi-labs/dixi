# Metrics catalog: one definition per metric

For admins, department owners and report editors. Dixi does not call any AI for these functions: they rely only on
your definitions, the SQL of your reports, and row counts.

## 1. Company metrics and department metrics

**Data → Catalog → Metrics.** A metric is a name, a meaning and a formula.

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

Everyone who can edit a report may propose a metric. It remains a draft until it is certified. A certified version is never
edited: each change creates a new version. Reports keep the version they were built with, and their owners are informed when a
newer version exists.

## 4. Metric descriptions in a report

A report package contains a `model` block in `spec.json`: the meaning of each number, its formula, the rows counted, the basis
of comparison and the charts that show it. Your AI writes this block; for reports created with **Make report draft**, it is
generated automatically. For an older report, open **Data → Metrics** and click **Copy AI request for metric definitions**.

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

## 7. Limitations

- Calculations are compared as written. Two formulas that give the same result in different ways are reported as
  different; an admin can publish with a reason.
- Some SQL dialect constructs cannot be read. In that case Dixi indicates this and makes no comparison.
- Dixi cannot determine whether a definition is correct for your business. Certification serves this purpose.
