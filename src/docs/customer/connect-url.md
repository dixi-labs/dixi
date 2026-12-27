# Connect a CSV or JSON link

Let reports read any web address that returns CSV or JSON.

**For** the person who manages connections. **You need** an address that starts with `https://` and opens without a sign-in page. For reports, not for Explore. For a Google Sheet, use [Google Sheets](connect-google-sheets.md) with a public link.

## Look at the address first

Open it in a private window of your browser. You should see the text of the file, or a download starts. When a web page appears instead, the address is that of a page, not of the data.

## Add the connection

1. Open **Data → Connections → + Add connection** and select **URL (CSV / JSON)**.
2. Enter a **Name**. The **ID** is made from it, e.g. `sales-db`. Reports refer to the ID, and it cannot be changed after saving.
3. Fill in the fields below.
4. Under **Shared with**, add the people or groups who may use it. Empty = only you and the admins.
5. Click **Test & save**. Dixi saves the connection when the test succeeds.

![The form for URL (CSV / JSON) in Dixi](img/form-url.png)

| Field | What to enter |
|---|---|
| **URL** | `https://…/data.csv` |
| **Format** | `csv` or `json`. Found out by itself when empty |
| **JSON rows path** | Where the rows are inside the answer, e.g. `data.items` |
| **CSV delimiter** | Comma or semicolon |
| **Auth header name, Auth header value** | For a service that asks for a key, e.g. `Authorization` and `Bearer …` |

## Check it

The test answers **Connected**. In the first report that uses the connection, compare one total and the
number of rows with the file. Explore does not read this source: to explore it, load the file through [Data entry](data-entry.md).

## Common problems

| Message | What to do |
|---|---|
| The address redirects | Enter the final address: open the link in a browser and copy what the address bar shows. |
| Access denied | The service asks for a key. Fill in the header fields. |
| All values are in one column | The file uses another delimiter. Enter `;` as **CSV delimiter**. |
| No rows in a JSON answer | Enter the **JSON rows path**. |

## Next

- Let an AI build a report on it: [build-reports.md](build-reports.md)
- Several files in SharePoint: [connect-excel-365.md](connect-excel-365.md#all-files-of-a-folder)
- All sources, and what to do when a test fails: [connect-your-data.md](connect-your-data.md)
