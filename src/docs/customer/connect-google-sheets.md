# Connect Google Sheets

Let reports read a Google Sheet and follow its changes at every refresh.

**For** the person who manages connections. **You need** the link of the sheet, and one of the three ways to sign in below. Google Sheets are for reports, not for Explore.

## Choose how Dixi signs in

| Way | When to use it | What to do first |
|---|---|---|
| **Public link** | The numbers are not secret | In Google Sheets: **Share → Anyone with the link → Viewer**. Everybody with the link can see the sheet |
| **Sign in with Google** | Quick, for your own sheet | An admin registers the [Google app](sign-in-connections.md) once. Refreshes stop when your access ends |
| **Service account key** | Reports that refresh on a schedule | See below |

**Service account:** in the [Google Cloud console](https://cloud.google.com/iam/docs/service-accounts-create), create a service account and a `.json` key. Turn on the **Google Sheets API** in the
same project. Then share the sheet with the email address of the service account, as **Viewer**.

## Add the connection

1. Open **Data → Connections → + Add connection** and select **Google Sheets**.
2. Enter a **Name**. The **ID** is made from it, e.g. `sales-db`. Reports refer to the ID, and it cannot be changed after saving.
3. Fill in the fields below.
4. Under **Shared with**, add the people or groups who may use it. Empty = only you and the admins.
5. Click **Test & save**. Dixi saves the connection when the test succeeds.

![The form for Google Sheets in Dixi](img/form-google-sheets.png)

| Field | What to enter |
|---|---|
| **Spreadsheet link** | The link of the sheet, or its ID |
| **Default range** | The tab and the columns, e.g. `Sheet1!A:Z`. The tab must exist |
| **Allow Forms to add rows** | **yes** only if a form in Dixi writes into this sheet. The account then needs the right to edit |

## Check it

The test answers **Connected**. In the first report that uses the connection, compare one total and the
number of rows with the sheet. Explore does not read this source: to explore it, load the file through [Data entry](data-entry.md).

## Common problems

| Message | What to do |
|---|---|
| The sheet is not shared as “Anyone with the link” | You chose **Public link**. Change the sharing in Google Sheets, or sign in instead. |
| No access to the sheet | Share it with the email address of the service account, or sign in with an account that can open it. |
| The Google API is not enabled for this project | Turn on the Google Sheets API in the project of the service account. |
| The sign-in has expired | Open the connection and sign in again. For a schedule, use a service account. |

## Next

- Let an AI build a report on it: [build-reports.md](build-reports.md)
- Collect rows without a sheet: [data-entry.md](data-entry.md)
- All sources, and what to do when a test fails: [connect-your-data.md](connect-your-data.md)
