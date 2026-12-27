# Set up sign-in for connections

Turn on “Sign in with Microsoft / Google / Databricks” for connections.

**For** the person who runs the server. **You need** the right to register an app with the provider, and access to `.env`.

Dixi can read data with a person's own account, as Power BI does. On the **Connections** page, an
admin selects **Authentication → Sign in with Microsoft / Google / Databricks** and signs in once in a pop-up window.
Dixi then refreshes reports with that access.

Because Dixi runs on **your** server, your Dixi address must be registered with each provider. This is done once, by
registering an **OAuth app** with each provider you want to use. No data passes through a server run by the Dixi vendor:
the sign-in takes place between your users, the provider and your own Dixi installation.

> This setup is required only for the “Sign in with …” options. Fixed credentials (service account key, token,
> service principal, app registration with client credentials, database password) do not require it and
> are the recommended choice for reports that refresh on a schedule.

## Before you start

1. **Your Dixi admin address**, e.g. `https://dixi.example.com/admin/`. It must be served over **https**.
2. **The redirect URI** = admin address + `_connections/oauth/callback`, e.g.
   `https://dixi.example.com/admin/_connections/oauth/callback`.
   The Connections form shows the exact value under **Account → Redirect URI to register**. Copy it from there.
3. Access to the `.env` file of your Dixi installation (next to `docker-compose.yml`).

![The form of an Excel 365 connection: the redirect URI to register is under Account](img/connection-sign-in.png)

After editing `.env`, apply it with:

```bash
./install.sh          # or: docker compose up -d
```

## Microsoft — Excel 365, OneDrive, SharePoint

1. Open the **Microsoft Entra admin center** → **App registrations** → **New registration**.
   - Name: `Dixi`
   - Supported account types: *Accounts in this organizational directory only* (recommended)
   - Redirect URI: platform **Web**, the redirect URI from above
2. **Certificates & secrets** → **New client secret**. Copy the value immediately: it is shown only once.
3. **API permissions** → **Add a permission** → **Microsoft Graph** → **Delegated permissions**:
   `Files.Read.All`, `Sites.Read.All`, `offline_access`, `openid`, `email`, `profile`.
   If your organization requires it, click **Grant admin consent**.
4. Copy the **Application (client) ID** and the **Directory (tenant) ID** from the Overview page.
5. In `.env`:

   ```ini
   DIXI_MS_CLIENT_ID=<Application (client) ID>
   DIXI_MS_CLIENT_SECRET=<client secret value>
   DIXI_MS_TENANT=<Directory (tenant) ID>
   ```

   `DIXI_MS_TENANT` limits sign-in to your organization. Omit it to accept any work or school account.

**Scheduled reports without a personal sign-in.** The same app can read files without a signed-in user: add Microsoft
Graph **Application permissions** `Files.Read.All` or `Sites.Read.All`, grant admin consent, then choose
**Authentication → App registration** on the Excel 365 connection and enter tenant ID, client ID and secret.

**All files of a folder** need no other permission: listing a folder and reading its files are covered by the same `Files.Read.All` or
`Sites.Read.All`, delegated or application. An account that is already signed in does not need to sign in again.

**National clouds** (e.g. US Government): also set `DIXI_MS_AUTHORITY` and `DIXI_GRAPH_URL`
(see `.env.example`).

## Google — Google Sheets, BigQuery

1. Open the **Google Cloud console** and select (or create) a project.
2. **APIs & Services → Library**: enable **Google Sheets API** and/or **BigQuery API**.
3. **APIs & Services → OAuth consent screen**:
   - User type **Internal** if you use Google Workspace (only your organization can sign in), otherwise **External**.
   - For **External**, click **Publish app** when the setup is complete. While an app is in *Testing*, its
     sign-ins expire after **7 days** and every report that uses it stops refreshing.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type **Web application**
   - Authorized redirect URI: the redirect URI from above
5. In `.env`:

   ```ini
   DIXI_GOOGLE_CLIENT_ID=<client ID>
   DIXI_GOOGLE_CLIENT_SECRET=<client secret>
   ```

Dixi requests read access only: `spreadsheets.readonly` for Sheets, `bigquery.readonly` for BigQuery.
For a BigQuery connection that signs in with Google, the **project ID** is required.

## Databricks

1. Open the **Databricks account console** → **Settings** → **App connections** → **Add connection**.
   - Redirect URL: the redirect URI from above
   - Access scopes: **All APIs** (`all-apis`) and **offline access** (`offline_access`)
   - Client secret: optional. Without one, Dixi signs in as a public client protected by PKCE.
2. In `.env`:

   ```ini
   DIXI_DBX_OAUTH_CLIENT_ID=<client ID>
   DIXI_DBX_OAUTH_CLIENT_SECRET=<client secret, if you created one>
   ```

A Databricks sign-in belongs to one workspace: if you change the host of a connection, sign in again.

## Add a sign-in connection

1. **Connections → + Add connection**, choose the type, then **Authentication → Sign in with …**.
2. Fill in the other fields, then click **Sign in with …**. Dixi saves the connection and opens the
   provider's sign-in window. Allow pop-ups for your Dixi address if the browser blocks it.
3. When the window closes, the connection shows **signed in as name@company.com**. Click **Test connection**.

## Operational notes

- **Refreshes run with the signed-in person's access.** If that person leaves, loses access to the data or
  changes their password, the connection stops working. For business-critical reports, prefer fixed
  credentials (service account, service principal, app registration).
- **When a sign-in expires** (password change, consent removed, Google app still in *Testing*, Microsoft
  account unused for 90 days), the Connections page shows a red banner and a **Sign in** button on that
  connection, and the report's build log names the connection that needs a new sign-in. Dixi checks every
  connection twice a day, so an expired sign-in is usually reported before the next scheduled refresh.
- **Security.** Dixi stores the provider's refresh token encrypted with `DIXI_SECRET_KEY`, never sends it
  to a browser, and provides each query only with a short-lived access token. Set `DIXI_SECRET_KEY` before you sign in.

## Common problems

| Message | Fix |
|---|---|
| *“… sign-in is not set up on this server”* | The `DIXI_…_CLIENT_ID` / `SECRET` for that provider is missing in `.env`, or `./install.sh` was not run after editing it. |
| Provider reports *redirect URI mismatch* (AADSTS50011, `redirect_uri_mismatch`) | The redirect URI registered with the provider must match the one shown in the form, character for character (https, host, `/admin/`, no trailing spaces). |
| *“Sign-in needs Dixi to be served over https”* | Serve Dixi over https (the bundled Caddy does this automatically) and open it through that address. |
| *“… returned no refresh token”* | Microsoft: add the `offline_access` permission. Google: sign in again (Dixi requests consent each time so that Google returns one). |
| *“sign-in has expired”* after one week (Google) | The Google consent screen is still in *Testing*. Publish the app, then sign in again. |
| Excel: *“cannot find the file from this link”* | Use **Copy link** in Excel / OneDrive / SharePoint, and check that the signed-in account (or the app registration) can open the file. |
| Excel: *“no folder found for this link”* | Use **Copy link** on the folder itself, and check that the signed-in account (or the app registration) can open it. |

## Next

- Add the connection: [connect-your-data.md](connect-your-data.md)
- All settings of `.env`: [settings.md](settings.md)
