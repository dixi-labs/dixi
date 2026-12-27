# Connecting your data

How to bring data into Dixi, and the setup required on your side for each type of source. Intended for the person who
manages Dixi (an admin, or an editor allowed to add connections).

## Three ways to add data

| Way | Where in Dixi | Use it when |
|---|---|---|
| **Connect a source** | **Data → Connections** | The data is already stored in a database, a data warehouse, a Google Sheet, an Excel file (or a folder of files) in OneDrive / SharePoint, CSV / Parquet files on Amazon S3 or Google Cloud Storage, or a CSV / JSON link. Reports read all of them on a schedule. Explore reads databases, warehouses and files on S3 / Google Cloud Storage only: to explore a spreadsheet, load it through **Data entry**. |
| **Let people send it** | **Data → Data entry** | There is no database: targets, budgets, price lists, a weekly count. Users upload Excel or CSV files, or fill in a web form; the data is stored in Dixi. |
| **Upload a finished report** | **Library → + Add → Report** | The report is already built elsewhere as one HTML page. No connection is needed: Dixi shares it, keeps each period and controls access to it. |

The methods can be combined: a report can read sales from your warehouse and targets from an uploaded table.

![Add connection: the types of data source](img/connection-types.png)

## Before you add a connection

1. **Use a read-only account.** Dixi only reads data, so provide an account with read access only: a SELECT-only database
   user, a read-only role, a service account with viewer rights. The data available to a connection is determined by that
   account's own grants at the source. Dixi controls only *which Dixi users* may query through it.
   Dixi also refuses SQL that writes, and functions it knows to read server files, reach other systems or hold up the
   database (`pg_read_file`, `dblink`, `LOAD_FILE`, `OPENROWSET`…). That is an extra check on a list of names. **The rights
   of the database account remain the real protection**: do not use a superuser or an administrator account.
2. **Let the Dixi server reach the source.** The connection is made from the Dixi server, not from the browser.
   For a database behind a firewall, allow the Dixi server's outbound IP address (firewall, security group,
   `pg_hba.conf`, Azure SQL firewall rules…). Cloud services reached over https (BigQuery, Google Sheets,
   Microsoft 365, Databricks, Snowflake, Athena, S3, Google Cloud Storage) need no inbound rule.
3. **Choose the sign-in method of the connection.** Some types offer “Sign in with Google / Microsoft / Databricks”: this is quick to
   set up, but refreshes run with that person's access and stop if the person leaves. For reports that refresh on a
   schedule, prefer a fixed credential (service account, service principal, app registration, database user).
   The “Sign in with …” options require a one-time OAuth app registration; see
   [sign-in-connections.md](sign-in-connections.md).
4. **Who may add connections** is set in `.env` with `DIXI_CONNECTIONS_BY`: `admins`, `editors` (the default:
   people who can edit at least one report) or `everyone`.

Passwords, keys and tokens are encrypted on the server and never shown again after saving.

## Steps to add a connection

1. **Data → Connections → + Add connection**, and select the type.
2. **Name** it (shown in lists) and give it an **ID** (lowercase letters, digits and dashes, e.g. `sales-db`).
   Reports and models refer to the connection by its ID, so choose an ID that will not need to change.
3. Choose the **Authentication** method if the type offers several, and fill in the fields (below).
4. **Test & save.** Dixi runs a small test query and saves the connection only if the test succeeds. **Save anyway** saves a
   connection that cannot be reached yet (for example while the firewall rule is pending). When you later change only the name
   or **Shared with**, the button reads **Save** and nothing is tested.
5. **Shared with**: the people or groups allowed to use this connection in their reports and models.

![A PostgreSQL connection with a read-only user, shared with the group Finance](img/connection-form.png)

## Each type

### Google Sheets

| Method | What you need |
|---|---|
| Public link | A sheet shared as “Anyone with the link — Viewer”. No key, no sign-in; read-only. Anyone with the link can also view the sheet. |
| Sign in with Google | A Google account that can open the sheet. Requires the Google OAuth app (see sign-in-connections.md). |
| Service account key | A Google Cloud service account and its `.json` key. Enable the **Google Sheets API** in its project and share the spreadsheet with the service account's email (Viewer; Editor if Forms should add rows). |

Fields: **Spreadsheet link** (paste the link or its ID) and **Default range**, e.g. `Sheet1!A:Z` — the tab name
must exist. **Allow Forms to add rows** = yes only if a Dixi form must write to this sheet.

### BigQuery

| Method | What you need |
|---|---|
| Sign in with Google | A Google account with access to the project. **Project ID** is then required. |
| Service account key | A service account with **BigQuery Job User** on the billing project and **BigQuery Data Viewer** on the datasets. Paste or upload its `.json` key; the project ID is read from the key. |

**Location**: the dataset region (`US`, `EU`, `asia-southeast1`…).

### Excel 365 / SharePoint

Reads an Excel workbook (`.xlsx`) or a CSV file stored in OneDrive or SharePoint, or **all files of one folder** as one table.

| Method | What you need |
|---|---|
| Sign in with Microsoft | Your own access to the file or folder. Requires the Microsoft OAuth app (see sign-in-connections.md). |
| App registration | An Entra ID app with the Microsoft Graph **application** permission `Files.Read.All` or `Sites.Read.All`, with admin consent. Fields: **Tenant ID**, **Client ID**, **Client secret**. Best for scheduled reports. |

Fields: **Read** = *One file*, **File link** (“Copy link” in Excel or OneDrive) and **Sheet / range**, e.g. `Sheet1` or
`Sheet1!A1:F500` (empty = the first sheet).

#### All files of a folder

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

### SQL Server / Azure SQL

A **SQL login** with `db_datareader` only. Windows and Entra sign-in are not supported.
Fields: **Host** (`sql.example.com` or `myserver.database.windows.net`), **Port** (1433), **Named instance** (e.g.
`SQLEXPRESS`; the port is then ignored), **Database**, **User**, **Password**, **Encryption** (`require`,
`verify-full`, or `disable` only if the server has no TLS). Azure SQL: add the Dixi server IP to the server's firewall rules.

```sql
CREATE LOGIN dixi_reader WITH PASSWORD = '<a long password>';
USE sales; CREATE USER dixi_reader FOR LOGIN dixi_reader;
ALTER ROLE db_datareader ADD MEMBER dixi_reader;
```

### PostgreSQL

A SELECT-only user, allowed from the Dixi server IP in `pg_hba.conf` and the firewall.
Fields: **Host**, **Port** (5432), **Database**, **User**, **Password**, **SSL mode**.

```sql
CREATE ROLE dixi_reader LOGIN PASSWORD '<a long password>';
GRANT CONNECT ON DATABASE sales TO dixi_reader;
GRANT USAGE ON SCHEMA public TO dixi_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO dixi_reader;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO dixi_reader;
```

### MySQL / MariaDB

A SELECT-only user allowed to connect from the Dixi server IP.
Fields: **Host**, **Port** (3306), **Database**, **User**, **Password**, **SSL mode**.

```sql
CREATE USER 'dixi_reader'@'<dixi server ip>' IDENTIFIED BY '<a long password>';
GRANT SELECT ON sales.* TO 'dixi_reader'@'<dixi server ip>';
```

### Databricks

Fields: **Workspace host** (`adb-xxxx.azuredatabricks.net`), **SQL warehouse ID**, optional **Default catalog** and
**Default schema**. The account needs **CAN USE** on the SQL warehouse and **SELECT** on the tables.

| Method | What you need |
|---|---|
| Sign in with Databricks | A Databricks account in that workspace. Requires the Databricks OAuth app (see sign-in-connections.md). |
| Personal access token | A token from **User settings → Developer** (`dapi…`). Refreshes depend on that person. |
| Service principal | A read-only service principal: **Client ID** and **Client secret**. Recommended for scheduled reports. |

### Snowflake

Fields: **Account identifier** (`myorg-myaccount`, or `xy12345.ap-southeast-1`), **User**, optional **Warehouse**,
**Database**, **Schema**, **Role** (a read-only role). **Host override** only for PrivateLink.

| Method | What you need |
|---|---|
| Key pair (recommended) | A service user with a read-only role and an RSA public key. Paste or upload the PKCS#8 private key (`.p8`); add the passphrase if the key is encrypted. |
| Programmatic access token | A Snowflake programmatic access token for the user. |

```sql
ALTER USER dixi_reader SET RSA_PUBLIC_KEY = '<public key, without the BEGIN / END lines>';
```

### Oracle Database

Oracle Database 12.1 and later. No Oracle client is required. A user with SELECT rights only.
Fields: **Host**, **Port** (1521, or 2484 with TLS), **Service name** (e.g. `ORCLPDB1`; not the SID), **User**, **Password**, **Encryption**
(*None*, *TLS*, or *TLS, and check the server name*).

```sql
CREATE USER dixi_reader IDENTIFIED BY "<a long password>";
GRANT CREATE SESSION TO dixi_reader;
GRANT SELECT ON sales.orders TO dixi_reader;    -- one line per table, or a role that holds the grants
```

- Oracle returns an unquoted alias in capitals: write `SUM(amount) AS "revenue"` when the page of a report expects `revenue`.
- An empty text and *no value* are the same to Oracle. A column of type `DATE` that holds only midnight counts as days.

### ClickHouse

A ClickHouse server or ClickHouse Cloud, through the HTTP interface. Fields: **Host**, **Port** (8443 with TLS, 8123 without), **Database**,
**User**, **Password**, **SSL mode** (`verify-full`; `require` for a self-signed certificate; `disable` without TLS).

```sql
CREATE USER dixi_reader IDENTIFIED BY '<a long password>';
GRANT SELECT ON shop.* TO dixi_reader;
```

Dixi asks the server for read-only queries and sends a few settings with each of them, so that numbers follow the same rules as in every other
source (a join without a match is empty, not 0). A profile with `readonly = 1` refuses settings: use a normal user as above, or `readonly = 2`.

### Amazon Redshift

A cluster or a serverless workgroup. Fields: **Host**, **Port** (5439), **Database**, **User**, **Password**, **SSL mode**. Allow the IP address of
the Dixi server in the security group; the endpoint must be publicly accessible, or reachable through a VPN.

```sql
CREATE USER dixi_reader PASSWORD '<A long password with 1 digit>';
GRANT USAGE ON SCHEMA public TO dixi_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO dixi_reader;
```

### Trino / Starburst

One connection reads one **Catalog** (e.g. `hive`, `iceberg`). Fields: **Host**, **Port** (443 with TLS, 8080 without), **Catalog**, optional
**Default schema**, **User**, and as authentication a password, a JWT or nothing. A password or a token is sent over https only.
In SQL of your own, compare a date column with a date: `order_date >= DATE '{{from_date}}'`.

### Amazon Athena

Fields: **AWS region**, **Access key ID** and **Secret access key** of an IAM user, optional **Default database**, **Workgroup** (`primary`) and
**Query result location** (`s3://…`, only if the workgroup has none). The SQL is that of Trino. AWS charges for the data each query reads.
The user needs `athena:StartQueryExecution`, `athena:GetQueryExecution`, `athena:GetQueryResults`, `athena:StopQueryExecution`, read access to the
Glue catalog and to the data in S3, and read and write access to the result location.

### Files on S3 / Google Cloud Storage

CSV, Parquet and JSON files in a bucket, for reports and for Explore. No database is needed: Dixi reads the files with DuckDB and accepts its SQL.

| Storage | What you need |
|---|---|
| Amazon S3 | **Bucket**, **AWS region**, **Access key ID** and **Secret access key** of an IAM user with `s3:ListBucket` on the bucket and `s3:GetObject` on its files. Both keys empty = a public bucket. |
| Google Cloud Storage | **Bucket** and the `.json` key of a service account with **Storage Object Viewer** on it. |
| Other S3-compatible storage | The same as S3, with the **Endpoint** of the service (MinIO, Cloudflare R2, Wasabi…). |

**Folder** limits the connection to one folder. The tables come from the names, without any setup:

| Files | Table |
|---|---|
| `orders/2026/01.csv`, `orders/2026/02.csv` | `orders`: all files below the folder, columns matched by name |
| `stores.csv` | `stores` |
| `sales/year=2025/a.parquet`, `sales/year=2026/a.parquet` | `sales`, with a column `year` |

- **Formats**: `.parquet`, `.csv`, `.tsv`, `.json`, `.jsonl`, `.ndjson`, the text formats also with `.gz`. Parquet is the fastest and keeps the types.
- **Dates in CSV files** must be written `2026-01-31`. `01/02/2026` could be January or February, so it stays text. Codes such as `007` keep their zeros.
- **Refused, with the reason**: a Delta Lake or Iceberg folder (it also holds files that no longer count: read it through Databricks, Athena or Trino)
  and a folder with several kinds of files.
- **Copies.** Dixi loads the files of the tables a query uses and keeps them in the data folder (`_files`), so a file that has not changed is loaded
  once. They are not part of the backups and are removed with the connection.
- **Limits**: 2 GB per query and 10,000 files per connection (`DIXI_FILES_MAX_MB`, `DIXI_FILES_MAX_FILES` in `.env`). For more, use a warehouse.
- `SELECT * FROM dixi_files` lists the tables found, with the number and size of their files.

### URL (CSV / JSON)

Any `https://` address that returns CSV or JSON. Fields: **URL**, **Format** (`csv` or `json`; detected when
empty), **JSON rows path** (e.g. `data.items`), **CSV delimiter**, and an optional **Auth header** (e.g. name
`Authorization`, value `Bearer …`). For a Google Sheet, use the Google Sheets type with “Public link” instead.

## Data entry: upload a file or fill in a form

For data that is not stored in a database. The data is stored in Dixi, and no installation is required. Each item on
the **Data entry** page collects one set of data, in two ways: people upload a file, or fill in a form. Both ways write
to the same rows, so an item can use either one or both.

![The Data entry page: two items people upload a file to, and one they fill in as a form](img/data-entry.png)

1. **Data → Data entry → + New** (admins), then choose how people will send the data:
   - **Upload file**: name the item, list its columns with their rules (type, required, key, allowed values…) or read them
     from a sample file, choose **Append** (each upload adds rows) or **Replace** (each upload replaces all rows), and who
     may upload.
   - **Fill in form**: write the questions (a weekly count, a target, a comment). Each question becomes a column.
   The other way can be added later: the **Form** tab adds a form to an item, and **Upload file** is available for every
   item. A form requires **Append**.
2. **Upload file**: users upload an `.xlsx` or `.csv` (up to 12 MB and 50,000 rows per file). Dixi checks every cell and
   shows errors by row and column before any data is written; **Submit** writes the data. A comma may only separate thousands
   (`1,234.5`), and a column where every number looks like `1.234` gets a warning, because the point may separate thousands. When the
   columns or rules of the item change between the check and Submit, nothing is saved: choose the file again.
   When the file needs tidying first, add **cleaning steps** (below): people then upload it as they receive it.
3. **Fill in form**: one entry at a time. Colleagues open the form in Dixi; people without an account use a link from
   **Form → Share**. People who only fill in the form see the form and their own entries, not the data.
   With **Keep the answer for the next entry** on a question (e.g. the store), the next entry starts with the same answer.
4. **Data → History** lists every upload and form entry; an append upload can be undone. **Settings** holds the columns,
   the rules and who may upload.
5. **Changing a form**: removing a question keeps its column and the answers already collected; it is listed under **Not in
   the form** and can be added back.

### Cleaning steps for messy files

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

Reports and Explore read the data through the built-in connection `dixi`, e.g.
`SELECT * FROM store_targets`. In Explore only admins can use `dixi`; they make a model of the table and share it with the others. **Data → Use in a report** on the item shows the exact SQL.

## Use the data

- **Explore**: **Explore → Models → New model**, select the connection and the table (and optional dimension
  tables), then drag fields onto the canvas. Readers explore the model without writing SQL.
- **Reports that refresh**: a report package names the connection by its ID (`"connection": "sales-db"`) and
  holds the SQL; Dixi runs it on schedule and keeps each period.
- **Use in a report** on a connection shows a ready-to-copy example for that type.

## Write SQL and go to a chart

**Explore → Models → New from SQL** is for people who may create models. Select the connection, then write one SELECT.

- **Suggestions** appear while you type: tables after `FROM`, columns after an alias such as `s.`, keywords of the database,
  names given with `AS` in `ORDER BY`. Ctrl+Space opens the list. Tab takes the first name; Enter takes a name only after you moved to it
  with an arrow key, otherwise it starts a new line. Only names that the connection may read are listed.
- **Run** (Ctrl+Enter) shows the first 200 rows, the type of each column and the time taken. Select a part of the text to run only that part.
  An error is shown beside its line when the database says where it is.
- **Create model and explore** saves the SELECT as a model and opens it in Explore. Only you and admins can open the model until you share it
  under **Models → Edit → Build access**. Columns that look like personal data are hidden in it.
- **Keyboard:** Tab indents, Shift+Tab goes back, Ctrl+/ turns lines into comments. Press Esc, then Tab, to leave the editor.

Only reading is allowed: one `SELECT` or `WITH … SELECT`, at most 60 seconds, and a limited number of queries per person and minute. On
SQL Server, `WITH` is not supported: create a view instead. A model does not keep `ORDER BY`; sort in the chart. The query boxes under
**People → Data scopes** use the same editor; Ctrl+Enter tests the query there.

## When the test fails

| Message or symptom | Usual cause |
|---|---|
| Timeout, “connection refused”, “ECONNREFUSED” | The Dixi server cannot reach the host: firewall, wrong port, or the database listens on localhost only. |
| “password authentication failed”, “Login failed” | Wrong user or password, or (PostgreSQL) no `pg_hba.conf` line for the Dixi server IP. |
| SSL / certificate errors | Try `require` instead of `verify-full`; use `disable` only if the server has no TLS. |
| Google Sheets “permission denied” / 403 | Share the sheet with the service account email, or sign in with an account that can open it. |
| “File … does not have the same columns as …” | A file of the folder has other column names. Correct its first row, or set **Missing columns** to *Stay empty*. |
| “No file in the folder fits the pattern …” | Check the file name pattern, and whether the files are in a subfolder. |
| “Microsoft limits the number of requests (HTTP 429)” | Too many reads in a short time. Refresh later, or use a narrower file name pattern. |
| BigQuery “Access Denied” | The account lacks BigQuery Job User (billing project) or Data Viewer (dataset). |
| “Sign in with …” is missing | This installation has no OAuth app for that provider yet; see [sign-in-connections.md](sign-in-connections.md). |
| A connection added by an editor cannot reach a private address | `DIXI_BLOCK_PRIVATE` stops non-admins from reaching private / loopback addresses. An admin must add that connection. |
