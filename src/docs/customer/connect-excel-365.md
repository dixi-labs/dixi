# Connect Excel 365 and SharePoint

Let reports read an Excel or CSV file in OneDrive or SharePoint, or all files of a folder as one table.

**For** the person who manages connections. **You need** the link of the file or folder, and a way to sign in. These files are for reports, not for Explore.

## Choose how Dixi signs in

| Way | When to use it | What to do first |
|---|---|---|
| **Sign in with Microsoft** | Quick, for files you can open | An admin registers the [Microsoft app](sign-in-connections.md) once. Refreshes stop when your access ends |
| **App registration** | Reports that refresh on a schedule | In Entra ID, register an app with the Microsoft Graph **application** permission `Files.Read.All` or `Sites.Read.All`, and give admin consent |

## Add the connection

1. Open **Data → Connections → + Add connection** and select **Excel 365 / SharePoint**.
2. Enter a **Name**. The **ID** is made from it, e.g. `sales-db`. Reports refer to the ID, and it cannot be changed after saving.
3. Fill in the fields below.
4. Under **Shared with**, add the people or groups who may use it. Empty = only you and the admins.
5. Click **Test & save**. Dixi saves the connection when the test succeeds.

![The form for Excel 365 / SharePoint in Dixi](img/form-excel-365.png)

| Field | What to enter |
|---|---|
| **Read** | **One file**, or **All files of a folder** (see below) |
| **File link** | In Excel or OneDrive: **Copy link** |
| **Sheet / range** | e.g. `Sheet1` or `Sheet1!A1:F500`. Empty = the first sheet |
| **Tenant ID, Client ID, Client secret** | Only for an app registration |

## All files of a folder

For files that look alike, such as one workbook per month or per store. The first row must hold the column names. For files with title
rows, totals or one column per month, use **Data entry** with cleaning steps. Set **Read** to *All files of a folder*:

| Field | Meaning |
|---|---|
| **Folder link** | **Copy link** on the folder in OneDrive or SharePoint. |
| **File name pattern** | Which files to read, e.g. `sales-*.xlsx`. `*` = any characters, `?` = one character; capital letters do not matter. Empty = `*.xlsx`. |
| **Subfolders** | *Do not read* (default) or *Read too*. Shortcuts to folders in another place are not followed; with *Read too* they stop the load. |
| **Missing columns** | *Stop the load and name the file* (default) or *Stay empty*. |
| **Sheet / range** | The same sheet and range in every workbook. Empty = the first sheet of each. It does not apply to CSV files. |

The result is one table with the rows of all files and two more columns: `_file` (the file name, with its subfolder) and
`_modified` (when the file was last changed, in UTC). Reports use it like a single file: `"connection": "monthly-sales", "range": ""`
reads the sheet or range set in the connection.

How it works:

- **The first row of every file holds the column names.** Columns are matched by name, in any order. A name that is missing,
  used twice or spelled differently stops the load, and the message names the file and the columns. Two names that differ only in capital
  letters or spaces (a double space, a line break, a non-breaking space) also stop it, with **Stay empty** too: use one spelling.
- **Stay empty** keeps the rows of files with fewer or more columns; the cells they do not have are empty. A file that has no column in
  common with the others still stops the load.
- **No file is skipped silently.** Excel's temporary files (`~$…`) are ignored. Every other file that fits the pattern
  must be readable: a locked, empty or damaged file, or a PDF that fits the pattern, stops the load with its name. The report then
  keeps its previous numbers.
- **Every refresh reads the folder again.** New files are included, and the rows of a deleted or renamed file disappear at the next
  refresh. Periods that Dixi already keeps do not change. To keep old rows, keep the files.
- **Dates and numbers.** A column that holds both dates and plain numbers, in one file or in two, stops the load: give the column the
  same cell format in all rows and files. Leave a cell without a date empty: a `0` counts as a number. Numbers and text in one column
  are reported by the test and in the log of the refresh.
- **CSV files.** Save them as **CSV UTF-8**. A file in which a quoted cell is never closed stops the load, with the number of the row.
- **The test** shows how many files fit the pattern, the first names, the total rows and the columns. With many files it may stop
  after about 80 seconds and says how many it read; a refresh always reads all of them.
- **Limits**: 500 files and 500 MB for one connection (`DIXI_FOLDER_MAX_FILES`, `DIXI_FOLDER_MAX_MB` in `.env`), 2,000,000 rows. Dixi
  reads four files at a time and waits when Microsoft asks it to slow down. For large folders, allow several minutes per refresh.

A folder needs the same permission as a file: `Files.Read.All` or `Sites.Read.All` (see the table above). The signed-in account
needs at least view access to the folder and every file in it.

## Check it

The test answers **Connected**; for a folder it also shows how many files fit, their first names, the rows and the columns. In the first report that uses the connection, compare one total and the
number of rows with the file. Explore does not read this source: to explore it, load the file through [Data entry](data-entry.md).

## Common problems

| Message | What to do |
|---|---|
| “File … does not have the same columns as …” | A file of the folder has other column names. Correct its first row, or set **Missing columns** to *Stay empty*. |
| “No file in the folder fits the pattern …” | Check the pattern, and whether the files are in a subfolder. |
| “Microsoft limits the number of requests (HTTP 429)” | Too many reads in a short time. Refresh later, or use a narrower pattern. |
| Access denied | The account cannot open the file, or the admin consent is missing. |
| The sign-in has expired | Open the connection and sign in again. For a schedule, use an app registration. |

## Next

- Let an AI build a report on it: [build-reports.md](build-reports.md)
- Files with title rows, totals or one column per month: [data-entry.md](data-entry.md#cleaning-steps-for-messy-files)
- All sources, and what to do when a test fails: [connect-your-data.md](connect-your-data.md)
