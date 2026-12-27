# Collect data with files and forms

When the data is in no database: let people upload an Excel file or fill in a form, and use the rows in a report.

**For** admins, who set it up. The people who send data need only access to the item. **You need** an example of the file, or the list of questions. The
data is stored in Dixi; nothing has to be installed.

![The Data entry page: two items people upload a file to, and one they fill in as a form](img/data-entry.png)

Each item on the page **Data entry** collects one set of data, such as targets, a price list or a weekly count. People upload a file, fill in a form, or
both: both ways write to the same rows.

## Set up an item for files

1. Open **Data → Data entry → + New** and choose **Upload file**.
2. Name the item. List its columns with their rules (type, required, key, allowed values…), or read them from a sample file.
3. Choose **Append** (each upload adds rows) or **Replace** (each upload replaces all rows).
4. Choose who may upload, and save.

People then upload an `.xlsx` or `.csv` file. Dixi checks every cell and shows errors by row and column before any data is written.
**Submit** writes the data.

- A comma may only separate thousands (`1,234.5`). A column where every number looks like `1.234` gets a warning, because the point may separate thousands.
- When the columns or rules of the item change between the check and **Submit**, nothing is saved: choose the file again.
- When the file needs tidying first, add [cleaning steps](#cleaning-steps-for-messy-files). People then upload it as they receive it.
- Up to 12 MB and 50,000 rows per file.

## Set up a form

1. Open **Data → Data entry → + New** and choose **Fill in form**. A form needs **Append**.
2. Write the questions: a weekly count, a target, a comment. Each question becomes a column.
3. Tick **Keep the answer for the next entry** on a question such as the store: the next entry then starts with the same answer.
4. Save. Colleagues open the form in Dixi. For people without an account, copy a link from **Form → Share**.

People who only fill in the form see the form and their own entries, not the data. When you remove a question, its column and the answers stay;
the question is listed under **Not in the form** and can be added back.

You can add the other way later: the tab **Form** adds a form to an item, and **Upload file** is available for every item.

## Cleaning steps for messy files

Many Excel files have title rows above the table, a total at the bottom, merged cells, or one column per month. An admin sets up
the cleaning once, and every later upload goes through the same steps.

1. **Settings → Cleaning steps → Set up steps → Choose a sample file**. Use a file as you usually receive it. It is only used to
   try the steps; its rows are not saved.
2. **Found in this file** lists the steps that the file seems to need. Click **Add** for one, or **Add all**. Nothing is added
   without a click. **+ Add step** has all the steps:

| Step | What it does |
|---|---|
| **Pick the sheet** | Reads the sheet with this name instead of the first one. |
| **Header row** | The row number of the header; the rows above are skipped. Two header rows can be joined («2026» over «Jan» becomes «2026 Jan»). |
| **Drop empty rows**, **Drop rows** | Drops rows without any value, or rows where a column is empty or equals, contains or starts with a text («Total»). |
| **Fill down** | An empty cell takes the value above, for merged cells and groups that are named once. A row with only numbers stops the file, because it may be a total without a label: drop that row first, or tick **Also fill rows that have only numbers**. |
| **Trim spaces**, **Replace text** | Removes extra spaces; replaces one text with another, exactly as typed. |
| **Split a column**, **Join columns** | Cuts a column at a separator; puts several columns into one. |
| **Turn columns into rows** | Jan, Feb, Mar… become one column with the month and one with the value. |
| **Rename columns**, **Remove columns** | Changes or leaves out columns. |
| **Read numbers**, **Read dates** | Reads `1.234,56`, `31/12/2026`, `12/31/2026`, `Jan 2026`. |

3. Each step shows what it did: rows in and out, the rows it dropped, examples. **Show rows** shows the rows before and after that
   step. Steps can be edited, moved, switched off and removed.
4. A new item gets its columns from the result. For an item that has columns, choose under **Match the columns** where each one
   comes from.
5. **Use these steps**, then **Save**.

Good to know:

- **Every upload shows what the steps did before Submit.** Errors name the row and the column of the original file.
- **A file that does not fit is refused**, with the step and what it expected, for example when the sheet was renamed or the header
  moved. Nothing is saved. Correct the file, or change the step.
- **New months**: with **All other columns, new ones too**, an April column is taken in by itself. The same goes for weeks, quarters
  and other names with a number. A total or an average is always refused, and so is a column that does not fit the others («Jan
  plan» between months), so no value is counted twice.
- **Columns that are not a series** (North, South): the step remembers the names of the sample. A new one is refused until an admin
  chooses a sample file with it and clicks **Take the columns of this file**. With **Only the ones that are here now**, every new
  column of the file is refused, also the ones to keep.
- **Totals with another name**: a suggested **Drop rows** step drops the exact text it found («Total»). When a row such as «Total Feb»
  is left, the result shows it under **Still looks like a total** before Submit.
- **The same header twice**: refused when the item uses one of the two columns. Remove or rename one of them in a step.
- Empty cells do not become rows, unless **Keep empty cells as rows** is on.
- **Data → History** shows which version of the steps each upload used. Changing the steps does not change rows already stored.
- Limits: 30 steps, 50,000 rows after the steps, 12 MB per file. Formulas are not supported; Excel's calculated values are read.
  One sheet may unpack to 160 MB and hold 10 million cells, counting the empty ones.

## Check what was sent

**Data → History** lists every upload and form entry, with the person and the time. An appended upload can be undone. **Settings** holds the columns,
the rules and who may upload.

1. Upload one real file yourself and compare the number of rows and one total with Excel.
2. Upload it again. With a **key** column, Dixi refuses rows whose key is already stored. Without one, the rows are now there twice: undo the second upload in
   **Data → History** and mark a key column.

## Use the data in a report

Reports and Explore read the data through the built-in connection `dixi`, e.g. `SELECT * FROM store_targets`. **Data → Use in a report** on the item shows
the exact SQL. In Explore only admins can use `dixi`: they [make a model](create-a-model.md) of the table and share it with the others.

## Common problems

| Problem | What to do |
|---|---|
| Errors in many rows of one column | The column has the wrong type, or the numbers use a decimal comma. Add the step **Read numbers**. |
| A file is refused by a cleaning step | The sheet was renamed or the header moved. Correct the file, or change the step. |
| Rows are there twice | The same file was uploaded twice. Undo one upload in **Data → History**, and mark a key column: Dixi then refuses the second one. |
| Somebody cannot open the form | Share the item with them, or send the link from **Form → Share**. |

## Next

- A complete example with a messy file: [case-weekly-excel.md](case-weekly-excel.md)
- A complete example with a form on the phone: [case-no-data.md](case-no-data.md)
