# Connect your data

Bring data into Dixi: read it from your database or spreadsheet, or let people send it.

**For** admins, and editors who may add connections. **You need** to know where the data is. For a database, you also need somebody who can create a read-only account.

## Three ways to add data

| Way | Where in Dixi | Use it when |
|---|---|---|
| **Connect a source** | **Data → Connections** | The data is already stored in a database, a data warehouse, a Google Sheet, an Excel file (or a folder of files) in OneDrive / SharePoint, CSV / Parquet files on Amazon S3 or Google Cloud Storage, or a CSV / JSON link. Reports read all of them on a schedule. Explore reads databases, warehouses and files on S3 / Google Cloud Storage only: to explore a spreadsheet, load it through **Data entry**. |
| **Let people send it** | **Data → Data entry** | There is no database: targets, budgets, price lists, a weekly count. Users upload Excel or CSV files, or fill in a web form; the data is stored in Dixi. |
| **Upload a finished report** | **Library → + Add → Report** | The report is already built elsewhere as one HTML page. No connection is needed: Dixi shares it, keeps each period and controls access to it. |

The methods can be combined: a report can read sales from your warehouse and targets from an uploaded table.

## Choose your source

Each page has the account to create, the fields to fill in, a check and the common problems.

| Source | For reports | For Explore |
|---|---|---|
| [PostgreSQL](connect-postgresql.md) | Yes | Yes |
| [MySQL and MariaDB](connect-mysql.md) | Yes | Yes |
| [SQL Server and Azure SQL](connect-sql-server.md) | Yes | Yes |
| [Oracle Database](connect-oracle.md) | Yes | Yes |
| [ClickHouse](connect-clickhouse.md) | Yes | Yes |
| [BigQuery](connect-bigquery.md) | Yes | Yes |
| [Snowflake](connect-snowflake.md) | Yes | Yes |
| [Databricks](connect-databricks.md) | Yes | Yes |
| [Amazon Redshift](connect-redshift.md) (beta) | Yes | Yes |
| [Amazon Athena](connect-athena.md) (beta) | Yes | Yes |
| [Trino and Starburst](connect-trino.md) | Yes | Yes |
| [Files on S3 or Google Cloud Storage](connect-s3-files.md) | Yes | Yes |
| [Google Sheets](connect-google-sheets.md) | Yes | No |
| [Excel 365 and SharePoint](connect-excel-365.md) | Yes | No |
| [CSV or JSON link](connect-url.md) | Yes | No |

To explore a spreadsheet, load it through [Data entry](data-entry.md).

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

## Add a connection

1. **Data → Connections → + Add connection**, and select the type.
2. **Name** it (shown in lists) and give it an **ID** (lowercase letters, digits and dashes, e.g. `sales-db`).
   Reports and models refer to the connection by its ID, so choose an ID that will not need to change.
3. Choose the **Authentication** method if the type offers several, and fill in the fields. The page of [your source](#choose-your-source) explains each one.
4. **Shared with**: the people or groups allowed to use this connection in their reports and models.
5. **Test & save.** Dixi runs a small test query and saves the connection only if the test succeeds. **Save anyway** saves a
   connection that cannot be reached yet (for example while the firewall rule is pending). When you later change only the name
   or **Shared with**, the button reads **Save** and nothing is tested.

![A PostgreSQL connection with a read-only user, shared with the group Finance](img/connection-form.png)

## Use the data

- **Explore:** make a [model](create-a-model.md) of a table. People explore the model without writing SQL and without access to the connection.
- **SQL:** write a query and turn it into a chart: [write-sql.md](write-sql.md).
- **Reports:** an AI writes the queries, or a report names the connection by its ID (`"connection": "sales-db"`). Dixi runs them on schedule. **Use in a
  report** on a connection shows an example to copy.

## When the test fails

| Message or symptom | Usual cause |
|---|---|
| “The server cannot be reached”, timeout, “connection refused” | The Dixi server cannot reach the host: a firewall, a wrong port, or a database that listens on its own computer only. |
| “Incorrect user, password or key”, “Login failed” | A wrong user or password, or the database does not accept this user from the Dixi server. |
| “Encryption mismatch”, certificate errors | Try `require` instead of `verify-full`. Use `disable` only if the server has no encryption. |
| “The sign-in has expired” | Open the connection and sign in again. For schedules, use a fixed account. |
| “Sign in with …” is missing | This installation has no app for that provider yet: see [sign-in-connections.md](sign-in-connections.md). |
| A connection added by an editor cannot reach a private address | Only connections added by an admin may reach addresses inside your network. Ask an admin to add it. |

The page of your source lists the messages that belong to it.

## Next

- Name the fields and decide who may explore: [create-a-model.md](create-a-model.md)
- Build the first report on it: [build-reports.md](build-reports.md)
