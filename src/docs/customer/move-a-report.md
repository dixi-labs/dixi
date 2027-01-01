# Move a report from another tool

Rebuild a report from Power BI, Tableau, Looker or Excel, and prove that the numbers are the same.

**For** the person who rebuilds the report. Keep the old report running: Dixi compares
its numbers with the new report one by one, and publishes the new one only when every difference is corrected, or accepted by the
report owner with a reason.

Start with one report that people know well. You need its numbers, access to its data source, and an AI assistant that builds the
new report.

## Power BI: check first what moves over

Dixi can read the project of a Power BI report and tell you what moves over, before you do any work.

1. In Power BI Desktop, open the report: **File → Save as**, type **Power BI project files (*.pbip)**, into an empty folder.
2. In Dixi: **Library → + Add → Report → Move from another tool**. Choose **Power BI**, then **Select the folder…**, or drop the folder on the page.
   A `.zip` of the folder works too. A `.pbix` file does not.
3. Clear the pages nobody uses any more. The answer is about the pages that are left. Hidden pages are cleared at first.

| Answer | Meaning |
|---|---|
| **Good fit** | Everything on these pages has a plain counterpart in Dixi |
| **Fits with changes** | The report can move. Some parts are written again, done differently, or need a decision |
| **Keep it in Power BI** | At least half of its charts do something Dixi does not do, such as key influencers or entering data in the report |
| **Checked in part** | The model is in the Power BI service, so the project holds no formulas. Open the model itself in Power BI Desktop and save that as a project |

Below the answer is every chart, formula, table and row-level security role, with its class and the reason:

| Class | What to do |
|---|---|
| **Moves over** | Nothing special |
| **Moves over, check it** | The same calculation exists. Compare the numbers (step 4) |
| **Write again, then review** | The AI writes it as SQL. Someone who knows the number reads it |
| **Done differently in Dixi** | Decide how: the reason says what Dixi offers |
| **Better left in Power BI** | Leave it there, or move the report without it |

The classes come from fixed rules, not from an AI. They tell you where the work is; whether the numbers are right is shown by the comparison.
Checking keeps nothing. When you click **Continue**, the result is kept with the move, and **Request for AI** then contains the old formulas.
Editors of the report can see them.

**What leaves your computer.** Dixi's page picks the files that describe the report: pages, charts, formulas and queries. The copy of the data
in the folder (`.pbi/cache.abf`) is not uploaded. Dixi does not keep filter values, rows typed into the report, passwords or keys in queries, or
what a row-level security role allows. Limits: 24 MB of such files, 6,000 files.

Not read: bookmarks (only counted), the look of the report, and the people in each security role.

## 1. Collect the old numbers

Export the data behind each chart, as Excel or CSV:

- **Power BI:** the chart's **⋯ → Export data → Summarized data**. If the option is missing, the report's author has switched it off.
- **Tableau:** **Download → Crosstab** or **Data**.
- **Looker:** the tile's **⋮ → Download data**.
- **Excel:** a file with the table on its first sheet, column titles on top.

Before exporting:

- Use an account that sees **every row**. If row-level security limits it, the totals are too low and every comparison fails.
- Note which filters are on. Power BI writes them under the table, and Dixi shows them to you.
- Choose a period that is closed, such as last month. Numbers that are still changing never agree.

A single figure, such as a card, can be typed as it is shown: `1.2M`, `12.5%`, `(3,400)`.

## 2. Add them to Dixi

**Library → + Add → Report → Move from another tool.** Enter the name, the code and the current tool, then add the files. The report does
not have to exist yet. For a report that is already in Dixi: open it, **Overview → Compare with the old report**.

![Add report: upload a finished page, refresh from a data source, or move from another tool](img/move-start.png)

Limits: 60 charts per report, 5 MB per file, 20,000 rows and 60 columns per chart.

Who can see these numbers: editors and owners of the report. A person whose rows are limited by row-level security cannot, because the
old numbers are not limited.

## 3. Build the report with AI

**Request for AI** writes the request for you: the charts, their columns and filters. Paste it into your assistant with
**screenshots of the old report**; Dixi does not store screenshots.

The request contains column names, not data. **Include example rows** adds rows of the old report; these leave Dixi when you paste them.
With a Power BI project it also contains the old formulas, with every value in them replaced by `"…"`. The same box adds those values, and the SQL.
An assistant connected to Dixi (**Account → AI access**) can read the old numbers by itself with `compare_numbers`, with a token that may edit.

## 4. Match the columns and compare

When the preview is ready, Dixi suggests which old column belongs to which new column. Check the suggestion, then click **Compare**.

| Result | Meaning |
|---|---|
| Match | The same number |
| Within rounding | The old report showed fewer digits: 1.2M and 1,240,000 agree |
| Different | Both reports have the number and it is not the same |
| Missing | The old report has the row, the new one does not |
| Extra | The new report has the row, the old one does not |
| Not compared | The column was left out, has no counterpart, or its chart is not matched yet. It is counted, never reported as a match, and does not hold back Publish: check this count before you publish |

Where the pattern is clear, Dixi names a likely cause: another unit, rows counted twice, a constant share such as tax, a name spelled
differently, only the last date differs. It is an indication; check it in the SQL.

![14 of 15 numbers match; revenue of the South is 3.8% lower than in the old report](img/move-compare.png)

## 5. Correct or accept each difference

- **The new report is wrong:** **Fix with AI** writes the request. Every new preview is compared again.
- **The old report is wrong, or the difference is intended:** the report owner selects the rows, clicks **Accept…** and enters the reason.
  An acceptance is about those two numbers: if the new number changes, it must be accepted again.

**Publish** stays unavailable while a difference is open. If the comparison no longer makes sense, the owner can use **Stop comparing…**
with a reason.

## 6. After Publish

Dixi keeps the record of the comparison: an Excel file with every number, old and new, the result, who accepted what and why.
Open it from **Compare with the old report**. Later packages are not compared with these numbers.

Run both reports side by side for one or two periods before you switch the old one off.

## Common problems

| What you see | What to do |
|---|---|
| Every number is different | Check the filters and the period of the export, and whether the exporting account saw every row |
| “same … Mark one more column” | The export has two rows that cannot be told apart. Mark the column that separates them as **Identifies the row** |
| Dates are read as day/month instead of month/day | Export dates as `2026-11-03`, or with the name of the month |
| 1.234 is read as one thousand, not 1.234 | **Change matching → decimal sign** |
| “no longer has the dataset” | The new package renamed its data. **Change matching**, then select the new name |

## Next

- Give people access and switch off the old one: [share-a-report.md](share-a-report.md)
- Set when the numbers are refreshed: [schedule-a-report.md](schedule-a-report.md)
