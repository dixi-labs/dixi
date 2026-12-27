# Connect files on S3 or Google Cloud Storage

Query CSV, Parquet and JSON files in a bucket as tables, without a database.

**For** the person who manages connections. **You need** the name of the bucket and a key that may only read it. Works for reports and for Explore. Dixi reads the files with DuckDB and accepts its SQL.

## Create a read-only key

| Storage | What to create |
|---|---|
| **Amazon S3** | An IAM user with `s3:ListBucket` on the bucket and `s3:GetObject` on its files. Leave both keys empty for a public bucket |
| **Google Cloud Storage** | A service account with **Storage Object Viewer** on the bucket, and its `.json` key |
| **Other storage with the S3 interface** (MinIO, Cloudflare R2, Wasabi…) | A key that may read the bucket, and the address of the service |

## Add the connection

1. Open **Data → Connections → + Add connection** and select **Files on S3 / Google Cloud Storage**.
2. Enter a **Name**. The **ID** is made from it, e.g. `sales-db`. Reports refer to the ID, and it cannot be changed after saving.
3. Fill in the fields below.
4. Under **Shared with**, add the people or groups who may use it. Empty = only you and the admins.
5. Click **Test & save**. Dixi saves the connection when the test succeeds.

![The form for Files on S3 / Google Cloud Storage in Dixi](img/form-s3-files.png)

| Field | What to enter |
|---|---|
| **Storage** | One of the three above |
| **Endpoint** | Only for other storage, e.g. `https://minio.example.com` |
| **Bucket** | The name, or `s3://bucket/folder` |
| **Folder** | Optional: read only what is below it |
| **AWS region** | e.g. `ap-southeast-1` |
| **Access key ID, Secret access key** | For S3 and other storage |
| **Service account key** | For Google Cloud Storage |

## Which files become which table

The tables come from the names, without any setup:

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

## Check it

Open **Explore → Models → New from SQL**, select the connection and run `SELECT * FROM dixi_files`. It lists the tables that were found, with the number and size of their files.

## Common problems

| Message | What to do |
|---|---|
| The bucket does not exist | Check its name and region. |
| Access denied | The key needs the right to list the bucket *and* to read its files. |
| A folder is refused | It holds several kinds of files, or it is a Delta Lake or Iceberg table. Read those through Databricks, Athena or Trino. |
| A date column is text | Write dates as `2026-01-31`, or read them in the SQL. |
| The query needs too much | Filter to fewer folders, or raise `DIXI_FILES_MAX_MB`: see [settings.md](settings.md#connections-and-sign-in-with-microsoft-google-databricks). |

## Next

- Name the fields and share the table with people who explore: [create-a-model.md](create-a-model.md)
- Look at the data with a query: [write-sql.md](write-sql.md)
- Let an AI build a report on it: [build-reports.md](build-reports.md)
- All sources, and what to do when a test fails: [connect-your-data.md](connect-your-data.md)
