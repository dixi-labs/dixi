# Connect Amazon Redshift

Let reports and Explore query a Redshift cluster or serverless workgroup with a read-only user.

**For** the person who manages connections. **You need** the endpoint and the right to create a user.

> **New.** This source has not been tried on many real accounts yet. Compare the first numbers with ones you trust, and please
> [tell us](https://github.com/dixi-labs/dixi/issues) what you find.

## Create a read-only user

```sql
CREATE USER dixi_reader PASSWORD '<A long password with 1 digit>';
GRANT USAGE ON SCHEMA public TO dixi_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO dixi_reader;
```

## Let Dixi reach the cluster

Allow the IP address of the Dixi server on port 5439 in the security group. The endpoint must be publicly accessible, or reachable through a VPN.

## Add the connection

1. Open **Data → Connections → + Add connection** and select **Amazon Redshift**.
2. Enter a **Name**. The **ID** is made from it, e.g. `sales-db`. Reports refer to the ID, and it cannot be changed after saving.
3. Fill in the fields below.
4. Under **Shared with**, add the people or groups who may use it. Empty = only you and the admins.
5. Click **Test & save**. Dixi saves the connection when the test succeeds.

![The form for Amazon Redshift in Dixi](img/form-redshift.png)

| Field | What to enter |
|---|---|
| **Host** | `my-cluster.abc123.ap-southeast-1.redshift.amazonaws.com` |
| **Port** | 5439 |
| **Database** | e.g. `dev` |
| **User, Password** | The user you created |
| **SSL mode** | `require` (encrypted), `verify-full` (also checks the certificate), or `disable` if the server has no encryption |

## Check it

The test says that it works. Then make sure that the account sees the right tables:

1. Open **Explore → Models → New from SQL** and select the connection.
2. Run `SELECT COUNT(*) FROM orders` with a table you know, and compare the number.

## Common problems

| Message | What to do |
|---|---|
| The server cannot be reached | The security group does not allow the Dixi server, or the endpoint is not publicly accessible. Enter the host without the port and the database name. |
| Incorrect user, password or key | Check the user and the password. Try them with another program from the Dixi server. |
| Encryption mismatch | Set **SSL mode** to `require` instead of `verify-full`. Use `disable` only if the server has no encryption. |
| A table is missing | The account has no right to read it. Run the `GRANT` for that table. |

## Next

- Name the fields and share the table with people who explore: [create-a-model.md](create-a-model.md)
- Look at the data with a query: [write-sql.md](write-sql.md)
- Let an AI build a report on it: [build-reports.md](build-reports.md)
- All sources, and what to do when a test fails: [connect-your-data.md](connect-your-data.md)
