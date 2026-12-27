# Connect PostgreSQL

Let reports and Explore query PostgreSQL with a read-only user.

**For** the person who manages connections, with the help of the database administrator. **You need** the address of the server and the right to create a role.

## Create a read-only user

```sql
CREATE ROLE dixi_reader LOGIN PASSWORD '<a long password>';
GRANT CONNECT ON DATABASE sales TO dixi_reader;
GRANT USAGE ON SCHEMA public TO dixi_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO dixi_reader;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO dixi_reader;
```

The last line also covers tables that the same owner creates later. Repeat the last three lines for each schema.

## Let Dixi reach the server

Allow the IP address of the Dixi server in `pg_hba.conf` and in the firewall, on port 5432.

## Add the connection

1. Open **Data → Connections → + Add connection** and select **PostgreSQL**.
2. Enter a **Name**. The **ID** is made from it, e.g. `sales-db`. Reports refer to the ID, and it cannot be changed after saving.
3. Fill in the fields below.
4. Under **Shared with**, add the people or groups who may use it. Empty = only you and the admins.
5. Click **Test & save**. Dixi saves the connection when the test succeeds.

![A PostgreSQL connection with a read-only user, shared with the group Finance](img/connection-form.png)

| Field | What to enter |
|---|---|
| **Host** | `db.example.com`, or an IP address |
| **Port** | 5432 |
| **Database** | e.g. `sales` |
| **User, Password** | The role you created |
| **SSL mode** | `require` (encrypted), `verify-full` (also checks the certificate), or `disable` if the server has no encryption |

## Check it

The test says that it works. Then make sure that the account sees the right tables:

1. Open **Explore → Models → New from SQL** and select the connection.
2. Run `SELECT COUNT(*) FROM orders` with a table you know, and compare the number.

## Common problems

| Message | What to do |
|---|---|
| The server cannot be reached | A firewall blocks the Dixi server, the port is wrong, or the database listens on its own computer only. Allow the IP address of the Dixi server. |
| Incorrect user, password or key | Check both. When they are right, `pg_hba.conf` has no line for the Dixi server. |
| Encryption mismatch | Set **SSL mode** to `require` instead of `verify-full`. Use `disable` only if the server has no encryption. |
| A table is missing | The account has no right to read it. Run the `GRANT` for that table. |

## Next

- Name the fields and share the table with people who explore: [create-a-model.md](create-a-model.md)
- Look at the data with a query: [write-sql.md](write-sql.md)
- Let an AI build a report on it: [build-reports.md](build-reports.md)
- All sources, and what to do when a test fails: [connect-your-data.md](connect-your-data.md)
