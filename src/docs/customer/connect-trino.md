# Connect Trino and Starburst

Let reports and Explore query one catalog of Trino or Starburst.

**For** the person who manages connections. **You need** the address of the coordinator, the name of the catalog, and a user who may only read it. One connection reads one catalog: add another for the next one.

## Let Dixi reach the server

Allow the IP address of the Dixi server on the port of the coordinator: usually 443, or 8080 without encryption. Give the user only the right to select, in the access rules of Trino or Starburst.

## Add the connection

1. Open **Data → Connections → + Add connection** and select **Trino / Starburst**.
2. Enter a **Name**. The **ID** is made from it, e.g. `sales-db`. Reports refer to the ID, and it cannot be changed after saving.
3. Fill in the fields below.
4. Under **Shared with**, add the people or groups who may use it. Empty = only you and the admins.
5. Click **Test & save**. Dixi saves the connection when the test succeeds.

![The form for Trino / Starburst in Dixi](img/form-trino.png)

| Field | What to enter |
|---|---|
| **Authentication** | **User and password**, **JWT** or **No password**. A password or a token is sent over https only |
| **Host** | `trino.example.com` |
| **Port** | 443 with encryption, 8080 without |
| **Catalog** | e.g. `hive` or `iceberg` |
| **Default schema** | Optional |
| **User** | The user who may only read |
| **SSL mode** | `verify-full`, `require` or `disable` |

## Check it

The test says that it works. Then make sure that the account sees the right tables:

1. Open **Explore → Models → New from SQL** and select the connection.
2. Run `SELECT COUNT(*) FROM sales.orders` with a table you know, and compare the number.

**In your own SQL**, compare a date column with a date: `order_date >= DATE '{{from_date}}'`.

## Common problems

| Message | What to do |
|---|---|
| The server cannot be reached | A firewall blocks the Dixi server, the port is wrong, or the coordinator is on another host. Allow the IP address of the Dixi server. |
| Incorrect user, password or key | Check the user and the password. Try them with another program from the Dixi server. |
| Encryption mismatch | Set **SSL mode** to `require` instead of `verify-full`. Use `disable` only if the server has no encryption. |
| A table is missing | It is in another catalog, or the user may not read it. |

## Next

- Name the fields and share the table with people who explore: [create-a-model.md](create-a-model.md)
- Look at the data with a query: [write-sql.md](write-sql.md)
- Let an AI build a report on it: [build-reports.md](build-reports.md)
- All sources, and what to do when a test fails: [connect-your-data.md](connect-your-data.md)
