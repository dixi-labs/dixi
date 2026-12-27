# Connect MySQL and MariaDB

Let reports and Explore query MySQL or MariaDB with a read-only user.

**For** the person who manages connections, with the help of the database administrator. **You need** the address of the server and the right to create a user.

## Create a read-only user

```sql
CREATE USER 'dixi_reader'@'<dixi server ip>' IDENTIFIED BY '<a long password>';
GRANT SELECT ON sales.* TO 'dixi_reader'@'<dixi server ip>';
```

## Let Dixi reach the server

Allow the IP address of the Dixi server on port 3306 in the firewall. The user above can sign in only from that address.

## Add the connection

1. Open **Data → Connections → + Add connection** and select **MySQL**.
2. Enter a **Name**. The **ID** is made from it, e.g. `sales-db`. Reports refer to the ID, and it cannot be changed after saving.
3. Fill in the fields below.
4. Under **Shared with**, add the people or groups who may use it. Empty = only you and the admins.
5. Click **Test & save**. Dixi saves the connection when the test succeeds.

![The form for MySQL in Dixi](img/form-mysql.png)

| Field | What to enter |
|---|---|
| **Host** | `db.example.com`, or an IP address |
| **Port** | 3306 |
| **Database** | e.g. `sales` |
| **User, Password** | The user you created |
| **SSL mode** | `require` (encrypted), `verify-full` (also checks the certificate), or `disable` if the server has no encryption |

## Check it

The test says that it works. Then make sure that the account sees the right tables:

1. Open **Explore → Models → New from SQL** and select the connection.
2. Run `SELECT COUNT(*) FROM orders` with a table you know, and compare the number.

**Versions:** median, percentile and standard deviation need MySQL 8.0 or later.

## Common problems

| Message | What to do |
|---|---|
| The server cannot be reached | A firewall blocks the Dixi server, the port is wrong, or the database listens on its own computer only. Allow the IP address of the Dixi server. |
| Incorrect user, password or key | Check both, and that the user is allowed from the IP address of the Dixi server. |
| Encryption mismatch | Set **SSL mode** to `require` instead of `verify-full`. Use `disable` only if the server has no encryption. |
| A table is missing | The account has no right to read it. Run the `GRANT` for that table. |

## Next

- Name the fields and share the table with people who explore: [create-a-model.md](create-a-model.md)
- Look at the data with a query: [write-sql.md](write-sql.md)
- Let an AI build a report on it: [build-reports.md](build-reports.md)
- All sources, and what to do when a test fails: [connect-your-data.md](connect-your-data.md)
