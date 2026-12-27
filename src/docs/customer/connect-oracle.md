# Connect Oracle Database

Let reports and Explore query Oracle Database 12.1 or later with a read-only user.

**For** the person who manages connections, with the help of the database administrator. **You need** the address of the server and its *service name*. No Oracle client is required.

## Create a read-only user

```sql
CREATE USER dixi_reader IDENTIFIED BY "<a long password>";
GRANT CREATE SESSION TO dixi_reader;
GRANT SELECT ON sales.orders TO dixi_reader;    -- one line per table, or a role that holds the grants
```

## Let Dixi reach the server

Allow the IP address of the Dixi server on port 1521, or 2484 with TLS.

## Add the connection

1. Open **Data → Connections → + Add connection** and select **Oracle Database**.
2. Enter a **Name**. The **ID** is made from it, e.g. `sales-db`. Reports refer to the ID, and it cannot be changed after saving.
3. Fill in the fields below.
4. Under **Shared with**, add the people or groups who may use it. Empty = only you and the admins.
5. Click **Test & save**. Dixi saves the connection when the test succeeds.

![The form for Oracle Database in Dixi](img/form-oracle.png)

| Field | What to enter |
|---|---|
| **Host** | `db.example.com`, or an IP address |
| **Port** | 1521, or 2484 with TLS |
| **Service name** | e.g. `ORCLPDB1`. Not the SID |
| **User, Password** | The user you created |
| **Encryption** | *None*, *TLS*, or *TLS, and check the server name* |

## Check it

The test says that it works. Then make sure that the account sees the right tables:

1. Open **Explore → Models → New from SQL** and select the connection.
2. Run `SELECT COUNT(*) FROM sales.orders` with a table you know, and compare the number.

**In your own SQL:**

- Oracle returns an unquoted alias in capitals: write `SUM(amount) AS "revenue"` when the page of a report expects `revenue`.
- An empty text and *no value* are the same to Oracle. A column of type `DATE` that holds only midnight counts as days.

## Common problems

| Message | What to do |
|---|---|
| The server cannot be reached | A firewall blocks the Dixi server, the port is wrong, or the database listens on its own computer only. Allow the IP address of the Dixi server. |
| The service name is not known to this server | It is not the SID. Ask the database administrator, or run `lsnrctl services` on the server. |
| The database and this connection do not agree on encryption | Check the field **Encryption**, and the port that belongs to it. |
| Incorrect user, password or key | Check the user and the password. Try them with another program from the Dixi server. |
| A table is missing | The account has no right to read it. Run the `GRANT` for that table. |

## Next

- Name the fields and share the table with people who explore: [create-a-model.md](create-a-model.md)
- Look at the data with a query: [write-sql.md](write-sql.md)
- Let an AI build a report on it: [build-reports.md](build-reports.md)
- All sources, and what to do when a test fails: [connect-your-data.md](connect-your-data.md)
