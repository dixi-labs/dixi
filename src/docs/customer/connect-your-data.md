# Connecting your data

How to bring data into Dixi, and the setup required on your side for each type of source. Intended for the person who
manages Dixi (an admin, or an editor allowed to add connections).

## Three ways to add data

| Way | Where in Dixi | Use it when |
|---|---|---|
| **Connect a source** | **Data → Connections** | The data is already stored in a database, a data warehouse, a Google Sheet, an Excel file in OneDrive / SharePoint or a CSV / JSON link. Reports and Explore read them directly, and refresh on a schedule. |
| **Let people send it** | **Data → Data entry** | There is no database: targets, budgets, price lists, a weekly count. Users upload Excel or CSV files, or fill in a web form; the data is stored in Dixi. |
| **Upload a finished report** | **Reports → + Add report** | The report is already built elsewhere as one HTML page. No connection is needed: Dixi shares it, keeps each period and controls access to it. |

The methods can be combined: a report can read sales from your warehouse and targets from an uploaded table.

## Before you add a connection

1. **Use a read-only account.** Dixi only reads data, so provide an account with read access only: a SELECT-only database
   user, a read-only role, a service account with viewer rights. The data available to a connection is determined by that
   account's own grants at the source. Dixi controls only *which Dixi users* may query through it.
2. **Let the Dixi server reach the source.** The connection is made from the Dixi server, not from the browser.
   For a database behind a firewall, allow the Dixi server's outbound IP address (firewall, security group,
   `pg_hba.conf`, Azure SQL firewall rules…). Cloud services reached over https (BigQuery, Google Sheets,
   Microsoft 365, Databricks, Snowflake) need no inbound rule.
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

Reads an Excel workbook (`.xlsx`) or a CSV file stored in OneDrive or SharePoint.

| Method | What you need |
|---|---|
| Sign in with Microsoft | Your own access to the file. Requires the Microsoft OAuth app (see sign-in-connections.md). |
| App registration | An Entra ID app with the Microsoft Graph **application** permission `Files.Read.All` or `Sites.Read.All`, with admin consent. Fields: **Tenant ID**, **Client ID**, **Client secret**. Best for scheduled reports. |

Fields: **File link** (“Copy link” in Excel or OneDrive) and **Sheet / range**, e.g. `Sheet1` or `Sheet1!A1:F500`
(empty = the first sheet).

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

### URL (CSV / JSON)

Any `https://` address that returns CSV or JSON. Fields: **URL**, **Format** (`csv` or `json`; detected when
empty), **JSON rows path** (e.g. `data.items`), **CSV delimiter**, and an optional **Auth header** (e.g. name
`Authorization`, value `Bearer …`). For a Google Sheet, use the Google Sheets type with “Public link” instead.

## Data entry: upload a file or fill in a form

For data that is not stored in a database. The data is stored in Dixi, and no installation is required. Each item on
the **Data entry** page collects one set of data, in two ways: people upload a file, or fill in a form. Both ways write
to the same rows, so an item can use either one or both.

1. **Data → Data entry → + New** (admins), then choose how people will send the data:
   - **Upload file**: name the item, list its columns with their rules (type, required, key, allowed values…) or read them
     from a sample file, choose **Append** (each upload adds rows) or **Replace** (each upload replaces all rows), and who
     may upload.
   - **Fill in form**: write the questions (a weekly count, a target, a comment). Each question becomes a column.
   The other way can be added later: the **Form** tab adds a form to an item, and **Upload file** is available for every
   item. A form requires **Append**.
2. **Upload file**: users upload an `.xlsx` or `.csv` (up to 12 MB and 50,000 rows per file). Dixi checks every cell and
   shows errors by row and column before any data is written; **Submit** writes the data.
3. **Fill in form**: one entry at a time. Colleagues open the form in Dixi; people without an account use a link from
   **Form → Share**. People who only fill in the form see the form and their own entries, not the data.
   With **Keep the answer for the next entry** on a question (e.g. the store), the next entry starts with the same answer.
4. **Data → History** lists every upload and form entry; an append upload can be undone. **Settings** holds the columns,
   the rules and who may upload.
5. **Changing a form**: removing a question keeps its column and the answers already collected; it is listed under **Not in
   the form** and can be added back.

Reports and Explore read the data through the built-in connection `dixi`, e.g.
`SELECT * FROM store_targets`. **Data → Use in a report** on the item shows the exact SQL.

## Use the data

- **Explore**: **Explore → Models → New model**, select the connection and the table (and optional dimension
  tables), then drag fields onto the canvas. Readers explore the model without writing SQL.
- **Reports that refresh**: a report package names the connection by its ID (`"connection": "sales-db"`) and
  holds the SQL; Dixi runs it on schedule and keeps each period.
- **Use in a report** on a connection shows a ready-to-copy example for that type.

## When the test fails

| Message or symptom | Usual cause |
|---|---|
| Timeout, “connection refused”, “ECONNREFUSED” | The Dixi server cannot reach the host: firewall, wrong port, or the database listens on localhost only. |
| “password authentication failed”, “Login failed” | Wrong user or password, or (PostgreSQL) no `pg_hba.conf` line for the Dixi server IP. |
| SSL / certificate errors | Try `require` instead of `verify-full`; use `disable` only if the server has no TLS. |
| Google Sheets “permission denied” / 403 | Share the sheet with the service account email, or sign in with an account that can open it. |
| BigQuery “Access Denied” | The account lacks BigQuery Job User (billing project) or Data Viewer (dataset). |
| “Sign in with …” is missing | This installation has no OAuth app for that provider yet; see [sign-in-connections.md](sign-in-connections.md). |
| A connection added by an editor cannot reach a private address | `DIXI_BLOCK_PRIVATE` stops non-admins from reaching private / loopback addresses. An admin must add that connection. |
