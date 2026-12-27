# Connect SQL Server and Azure SQL

Let reports and Explore query SQL Server or Azure SQL with a read-only login.

**For** the person who manages connections, with the help of the database administrator. **You need** the address of the server and the right to create a login.

## Create a read-only login

```sql
CREATE LOGIN dixi_reader WITH PASSWORD = '<a long password>';
USE sales; CREATE USER dixi_reader FOR LOGIN dixi_reader;
ALTER ROLE db_datareader ADD MEMBER dixi_reader;
```

It must be a **SQL login**. Windows and Entra sign-in are not supported.

## Let Dixi reach the server

Allow the IP address of the Dixi server on port 1433 in the firewall. For Azure SQL, add it to the firewall rules of the server.

## Add the connection

1. Open **Data → Connections → + Add connection** and select **SQL Server**.
2. Enter a **Name**. The **ID** is made from it, e.g. `sales-db`. Reports refer to the ID, and it cannot be changed after saving.
3. Fill in the fields below.
4. Under **Shared with**, add the people or groups who may use it. Empty = only you and the admins.
5. Click **Test & save**. Dixi saves the connection when the test succeeds.

![The form for SQL Server in Dixi](img/form-sql-server.png)

| Field | What to enter |
|---|---|
| **Host** | `sql.example.com` or `myserver.database.windows.net` |
| **Port** | 1433 |
| **Named instance** | e.g. `SQLEXPRESS`. The port is then ignored |
| **Database** | e.g. `sales` |
| **User (SQL login), Password** | The login you created |
| **Encryption** | `require` (encrypted), `verify-full` (also checks the certificate), or `disable` if the server has no encryption |

## Check it

The test says that it works. Then make sure that the account sees the right tables:

1. Open **Explore → Models → New from SQL** and select the connection.
2. Run `SELECT COUNT(*) FROM orders` with a table you know, and compare the number.

**In your own SQL:** a SELECT that starts with `WITH` cannot be used as a model. Create a view instead.

## Common problems

| Message | What to do |
|---|---|
| The server cannot be reached | A firewall blocks the Dixi server, the port is wrong, or the database listens on its own computer only. Allow the IP address of the Dixi server. |
| Incorrect user, password or key | Check the user and the password. Try them with another program from the Dixi server. |
| Encryption mismatch | Set **Encryption** to `require` instead of `verify-full`. Use `disable` only if the server has no encryption. |
| A table is missing | The account has no right to read it. Run the `GRANT` for that table. |

## Next

- Name the fields and share the table with people who explore: [create-a-model.md](create-a-model.md)
- Look at the data with a query: [write-sql.md](write-sql.md)
- Let an AI build a report on it: [build-reports.md](build-reports.md)
- All sources, and what to do when a test fails: [connect-your-data.md](connect-your-data.md)
