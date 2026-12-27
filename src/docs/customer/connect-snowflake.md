# Connect Snowflake

Let reports and Explore query Snowflake with a service user and a read-only role.

**For** the person who manages connections. **You need** the right to create a user and a role in Snowflake, and `openssl` for the key.

## Create a read-only user

1. Create a key pair on your computer:

   ```bash
   openssl genrsa 2048 | openssl pkcs8 -topk8 -inform PEM -out dixi_key.p8 -nocrypt
   openssl rsa -in dixi_key.p8 -pubout -out dixi_key.pub
   ```

2. In Snowflake, create the role and the user:

   ```sql
   CREATE ROLE dixi_reader_role;
   GRANT USAGE ON WAREHOUSE reporting TO ROLE dixi_reader_role;
   GRANT USAGE ON DATABASE sales TO ROLE dixi_reader_role;
   GRANT USAGE ON SCHEMA sales.public TO ROLE dixi_reader_role;
   GRANT SELECT ON ALL TABLES IN SCHEMA sales.public TO ROLE dixi_reader_role;
   CREATE USER dixi_reader DEFAULT_ROLE = dixi_reader_role DEFAULT_WAREHOUSE = reporting;
   GRANT ROLE dixi_reader_role TO USER dixi_reader;
   ALTER USER dixi_reader SET RSA_PUBLIC_KEY = '<public key, without the BEGIN / END lines>';
   ```

Instead of a key pair, Dixi also takes a **programmatic access token** of the user.

## Add the connection

1. Open **Data → Connections → + Add connection** and select **Snowflake**.
2. Enter a **Name**. The **ID** is made from it, e.g. `sales-db`. Reports refer to the ID, and it cannot be changed after saving.
3. Fill in the fields below.
4. Under **Shared with**, add the people or groups who may use it. Empty = only you and the admins.
5. Click **Test & save**. Dixi saves the connection when the test succeeds.

![The form for Snowflake in Dixi](img/form-snowflake.png)

| Field | What to enter |
|---|---|
| **Account identifier** | `myorg-myaccount`, or `xy12345.ap-southeast-1` |
| **User** | `dixi_reader` |
| **Warehouse, Database, Schema** | e.g. `reporting`, `sales`, `public` |
| **Role** | The read-only role |
| **Private key (PEM)** | The content of `dixi_key.p8`, or drop the file. Add the passphrase if the key has one |
| **Host override** | Only for PrivateLink |

## Check it

The test says that it works. Then make sure that the account sees the right tables:

1. Open **Explore → Models → New from SQL** and select the connection.
2. Run `SELECT COUNT(*) FROM orders` with a table you know, and compare the number.

## Common problems

| Message | What to do |
|---|---|
| Incorrect user, password or key | The public key in Snowflake does not belong to this private key, or it holds the BEGIN / END lines. |
| The server cannot be reached | The account identifier is wrong. It is the part before `.snowflakecomputing.com`. |
| A table is missing | The account has no right to read it. Run the `GRANT` for that table. |

## Next

- Name the fields and share the table with people who explore: [create-a-model.md](create-a-model.md)
- Look at the data with a query: [write-sql.md](write-sql.md)
- Let an AI build a report on it: [build-reports.md](build-reports.md)
- All sources, and what to do when a test fails: [connect-your-data.md](connect-your-data.md)
