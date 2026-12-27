# Connect ClickHouse

Let reports and Explore query a ClickHouse server or ClickHouse Cloud with a read-only user.

**For** the person who manages connections. **You need** the address of the server and the right to create a user. Dixi uses the HTTP interface.

## Create a read-only user

```sql
CREATE USER dixi_reader IDENTIFIED BY '<a long password>';
GRANT SELECT ON shop.* TO dixi_reader;
```

Do not give it a profile with `readonly = 1`. Dixi asks for read-only queries itself and sends a few settings with each of them, so that numbers follow the same rules as in every
other source. `readonly = 1` refuses those settings; `readonly = 2` works.

## Let Dixi reach the server

Allow the IP address of the Dixi server on port 8443, or 8123 without encryption.

## Add the connection

1. Open **Data → Connections → + Add connection** and select **ClickHouse**.
2. Enter a **Name**. The **ID** is made from it, e.g. `sales-db`. Reports refer to the ID, and it cannot be changed after saving.
3. Fill in the fields below.
4. Under **Shared with**, add the people or groups who may use it. Empty = only you and the admins.
5. Click **Test & save**. Dixi saves the connection when the test succeeds.

![The form for ClickHouse in Dixi](img/form-clickhouse.png)

| Field | What to enter |
|---|---|
| **Host** | `abc123.eu-west-1.aws.clickhouse.cloud`, or an IP address |
| **Port** | 8443 with encryption, 8123 without |
| **Database** | `default` when empty |
| **User, Password** | The user you created |
| **SSL mode** | `verify-full`; `require` for a certificate the server signed itself; `disable` without encryption |

## Check it

The test says that it works. Then make sure that the account sees the right tables:

1. Open **Explore → Models → New from SQL** and select the connection.
2. Run `SELECT COUNT(*) FROM shop.orders` with a table you know, and compare the number.

## Common problems

| Message | What to do |
|---|---|
| The server cannot be reached | You entered the port of the native protocol (9000 or 9440). Use 8443 or 8123, and allow the Dixi server in the firewall. |
| A setting is refused | The user has a profile with `readonly = 1`. Use a normal profile, or `readonly = 2`. |
| Incorrect user, password or key | Check the user and the password. Try them with another program from the Dixi server. |
| Encryption mismatch | Set **SSL mode** to `require` instead of `verify-full`. Use `disable` only if the server has no encryption. |
| A table is missing | The account has no right to read it. Run the `GRANT` for that table. |

## Next

- Name the fields and share the table with people who explore: [create-a-model.md](create-a-model.md)
- Look at the data with a query: [write-sql.md](write-sql.md)
- Let an AI build a report on it: [build-reports.md](build-reports.md)
- All sources, and what to do when a test fails: [connect-your-data.md](connect-your-data.md)
