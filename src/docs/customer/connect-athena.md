# Connect Amazon Athena

Let reports and Explore query a data lake on S3 through Athena.

**For** the person who manages connections. **You need** the right to create an IAM user, and a folder in S3 for the query results.

> **New.** This source has not been tried on many real accounts yet. Compare the first numbers with ones you trust, and please
> [tell us](https://github.com/dixi-labs/dixi/issues) what you find.

## Create a user with the least rights

Create an IAM user with an access key and these rights:

| On | Rights |
|---|---|
| Athena | `athena:StartQueryExecution`, `athena:GetQueryExecution`, `athena:GetQueryResults`, `athena:StopQueryExecution` |
| Glue Data Catalog | Read the databases, tables and partitions |
| The data in S3 | Read |
| The folder for query results | Read and write |

## Add the connection

1. Open **Data → Connections → + Add connection** and select **Amazon Athena**.
2. Enter a **Name**. The **ID** is made from it, e.g. `sales-db`. Reports refer to the ID, and it cannot be changed after saving.
3. Fill in the fields below.
4. Under **Shared with**, add the people or groups who may use it. Empty = only you and the admins.
5. Click **Test & save**. Dixi saves the connection when the test succeeds.

![The form for Amazon Athena in Dixi](img/form-athena.png)

| Field | What to enter |
|---|---|
| **AWS region** | e.g. `ap-southeast-1` |
| **Default database** | Optional |
| **Workgroup** | `primary` when empty |
| **Query result location** | `s3://bucket/athena/`. Only if the workgroup has none |
| **Data catalog** | `AwsDataCatalog` when empty |
| **Access key ID, Secret access key** | The key of the IAM user |

## Check it

The test says that it works. Then make sure that the account sees the right tables:

1. Open **Explore → Models → New from SQL** and select the connection.
2. Run `SELECT COUNT(*) FROM orders` with a table you know, and compare the number.

**Costs:** AWS charges for the data each query reads. In a model of a large table, set a [required date filter](create-a-model.md#restrictions) on the partition column.

**In your own SQL:** Athena uses the SQL of Trino. Compare a date column with a date: `order_date >= DATE '2026-01-01'`.

## Common problems

| Message | What to do |
|---|---|
| Incorrect user, password or key | Create a new access key for the IAM user and paste both parts. |
| Access denied | One of the rights above is missing. Most often it is the write access to the folder for results. |
| No location for the results | The workgroup has none. Fill in **Query result location**. |
| A table is missing | It is in another database, or in another region. |

## Next

- Name the fields and share the table with people who explore: [create-a-model.md](create-a-model.md)
- Look at the data with a query: [write-sql.md](write-sql.md)
- Let an AI build a report on it: [build-reports.md](build-reports.md)
- All sources, and what to do when a test fails: [connect-your-data.md](connect-your-data.md)
