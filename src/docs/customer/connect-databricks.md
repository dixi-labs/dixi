# Connect Databricks

Let reports and Explore query tables in Databricks through a SQL warehouse.

**For** the person who manages connections. **You need** a SQL warehouse, and an account with **CAN USE** on it and **SELECT** on the tables.

## Choose how Dixi signs in

| Way | When to use it | What to do first |
|---|---|---|
| **Service principal** | Reports that refresh on a schedule | Create a service principal that may only read, and a secret for it. Copy the client ID and the client secret |
| **Personal access token** | To try it | In Databricks: **User settings → Developer**. The token starts with `dapi`. Refreshes depend on that person |
| **Sign in with Databricks** | Quick, for one workspace | An admin registers the [Databricks app](sign-in-connections.md#databricks) once |

Give the account the rights, for example:

```sql
GRANT USE CATALOG ON CATALOG main TO `dixi-reader`;
GRANT USE SCHEMA, SELECT ON SCHEMA main.sales TO `dixi-reader`;
```

## Add the connection

1. Open **Data → Connections → + Add connection** and select **Databricks**.
2. Enter a **Name**. The **ID** is made from it, e.g. `sales-db`. Reports refer to the ID, and it cannot be changed after saving.
3. Fill in the fields below.
4. Under **Shared with**, add the people or groups who may use it. Empty = only you and the admins.
5. Click **Test & save**. Dixi saves the connection when the test succeeds.

![The form for Databricks in Dixi](img/form-databricks.png)

| Field | What to enter |
|---|---|
| **Workspace host** | `adb-xxxx.azuredatabricks.net` |
| **SQL warehouse ID** | On the page of the warehouse, next to its name |
| **Default catalog, Default schema** | Optional. Used for table names without them |
| **Token, or Client ID and Client secret** | As chosen above |

## Check it

The test says that it works. Then make sure that the account sees the right tables:

1. Open **Explore → Models → New from SQL** and select the connection.
2. Run `SELECT COUNT(*) FROM main.sales.orders` with a table you know, and compare the number.

**Costs:** a query starts the warehouse when it is stopped, so the first one can take minutes. Set **Auto stop** on the warehouse.

## Common problems

| Message | What to do |
|---|---|
| Access denied. Check the token or the permissions | The token has expired, or the account has no **CAN USE** on the warehouse. |
| Not found | Check the ID of the warehouse. |
| The server cannot be reached | Check the host: without `https://`. Does the workspace allow only certain IP addresses? Add the Dixi server. |
| A table is missing | The account has no right to read it. Run the `GRANT` for that table. |

## Next

- Name the fields and share the table with people who explore: [create-a-model.md](create-a-model.md)
- Look at the data with a query: [write-sql.md](write-sql.md)
- Let an AI build a report on it: [build-reports.md](build-reports.md)
- All sources, and what to do when a test fails: [connect-your-data.md](connect-your-data.md)
