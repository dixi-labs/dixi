# Connect BigQuery

Let reports and Explore query BigQuery with a read-only account.

**For** the person who manages connections. **You need** the right to create a service account in Google Cloud, or a Google account that can read the data.

## Create a read-only account

1. In the [Google Cloud console](https://cloud.google.com/iam/docs/service-accounts-create), create a service account.
2. Give it **BigQuery Job User** on the project that pays for the queries.
3. Give it **BigQuery Data Viewer** on each dataset it may read.
4. Create a `.json` key and download it.

**Without a service account:** choose **Sign in with Google**. An admin registers the [Google app](sign-in-connections.md) once. Refreshes then use your access and stop when it ends.

## Add the connection

1. Open **Data → Connections → + Add connection** and select **BigQuery**.
2. Enter a **Name**. The **ID** is made from it, e.g. `sales-db`. Reports refer to the ID, and it cannot be changed after saving.
3. Fill in the fields below.
4. Under **Shared with**, add the people or groups who may use it. Empty = only you and the admins.
5. Click **Test & save**. Dixi saves the connection when the test succeeds.

![The form for BigQuery in Dixi](img/form-bigquery.png)

| Field | What to enter |
|---|---|
| **Authentication** | **Service account key** or **Sign in with Google** |
| **Service account key** | Paste the `.json` key, or drop the file |
| **Project ID** | Read from the key when empty. Required when you sign in |
| **Location** | The region of the dataset, e.g. `EU` or `asia-southeast1` |

## Check it

The test says that it works. Then make sure that the account sees the right tables:

1. Open **Explore → Models → New from SQL** and select the connection.
2. Run `SELECT COUNT(*) FROM dataset.orders` with a table you know, and compare the number.

**Costs:** Google charges for the data each query reads. In a model of a large table, set a [required date filter](create-a-model.md#restrictions).

## Common problems

| Message | What to do |
|---|---|
| Missing role BigQuery Job User on the billing project | Give the role to the service account on the *project*, not on the dataset. |
| Missing BigQuery Data Viewer on the dataset | Give the role on the dataset you want to read. |
| Not found | The **Location** is not that of the dataset, or the name is wrong. |

## Next

- Name the fields and share the table with people who explore: [create-a-model.md](create-a-model.md)
- Let an AI build a report on it: [build-reports.md](build-reports.md)
- All sources, and what to do when a test fails: [connect-your-data.md](connect-your-data.md)
