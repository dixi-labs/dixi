# Install Dixi on a server

Run Dixi for your organization, with its own address, HTTPS and sign-in.

**For** the administrator of the server. **You need** basic Linux and Docker skills, a domain name, and about **30 minutes**. Only trying it out? Use
[quick-start.md](quick-start.md).

## 1. What is in the folder

The `src/` folder of the repository:

```
src/
├─ install.sh                 installer: prepares settings, builds the image, starts Dixi
├─ Dockerfile                 the Dixi image
├─ docker-compose.yml         the services: app, caddy (HTTPS + sign-in), oauth2-proxy (single sign-on)
├─ .env.example               all settings, with comments
├─ deploy/                    Caddy configuration for name-and-password or single sign-on
├─ app/                       the Dixi server
└─ docs/customer/             this guide and the other guides
```

Dixi keeps **all data on your server**. It never sends your data or user information to the vendor.

## 2. Requirements

| | Minimum | Notes |
|---|---|---|
| Server | Linux x86-64, 1 vCPU, **2 GB RAM**, 20 GB disk (to try it on a Mac or Windows PC, see [quick-start.md](quick-start.md)) | Ubuntu 22.04/24.04, Debian 12, RHEL 9 or similar. Large reports need more RAM during a refresh. |
| Software | **Docker Engine 24+** with the **Compose v2** plugin | Check: `docker compose version` |
| Address | A domain name pointing to the server (DNS A/AAAA record), e.g. `dixi.example.com` | |
| Network in | Ports **80** and **443** open to your users | Port 80 is used once to obtain the HTTPS certificate (Let's Encrypt), then to redirect to https |
| Network out | HTTPS to your data sources and to Let's Encrypt | If access is only through a proxy, see “Outbound proxy” below |

Dixi itself uses about 150 MB of memory at rest; the compose file caps it at 1 GB (`DIXI_MEM_LIMIT`).

**Memory and people at the same time.** Dixi keeps about 250 MB of that cap for itself and shares the rest between queries and refreshes. A query
counts for 100 MB, so 1 GB runs about 7 at the same time and 2 GB about 17. A query on files in S3 or Google Cloud Storage counts for 484 MB
(`DIXI_FILES_MEMORY_MB` plus 100), so 1 GB runs one at a time and 2 GB three. More than that wait for their turn, people before
background work. After 30 seconds without room, the person reads *Dixi is busy*, and **Health** shows it. To give people more room, raise
`DIXI_MEM_LIMIT`. To use less than what fits, set **Health → Server resources → Memory for queries and refreshes**, or `DIXI_WORK_MEM_MB`
in `.env`, which then wins over the page.

**Outbound proxy.** If the server reaches the internet only through a proxy, add
`HTTPS_PROXY=http://proxy.example.com:3128` to `.env`: data refreshes (the queries to your sources) use it.
“Sign in with …” connections, email, Telegram delivery and Let's Encrypt still need direct outbound access.

## 3. Install

### 3.1 Get the code

```bash
# on the server
git clone https://github.com/dixi-labs/dixi.git
cd dixi/src
```

Keep this folder: it holds your settings (`.env`) and sign-in list. Upgrades (`git pull`) replace the other files.

### 3.2 First run: create the settings

```bash
sudo ./install.sh
```

The first run creates `.env` with two random secrets (`DIXI_SECRET_KEY`,
`DIXI_PROXY_SECRET`). It then stops and prompts you to edit `.env`.

### 3.3 Edit `.env`

Open `.env` and set at least:

| Setting | Example | Meaning |
|---|---|---|
| `DIXI_DOMAIN` | `dixi.example.com` | The address users open. Must point to this server. |
| `DIXI_ORG_NAME` | `Example Corp` | Shown in “Everyone at …” when sharing. |
| `DIXI_EMAIL_DOMAINS` | `example.com` | Email domains that can be given access. Empty = any domain. |
| `ADMIN_EMAILS` | `it.admin@example.com` | Root admins. They cannot be removed in the app, which guarantees administrator access. |
| `DIXI_BASIC_DOMAIN` | `example.com` | With name-and-password sign-in, user `anna` becomes `anna@example.com`. |
| `DIXI_TZ` | `Europe/Berlin` | Your time zone by name: schedules, dates and displayed times. Follows daylight saving time. Takes precedence over `DIXI_TZ_OFFSET_MIN`. |
| `DIXI_TZ_OFFSET_MIN` | `420` | Without `DIXI_TZ`: a fixed number of minutes from UTC (420 = UTC+7). |

Never share `.env`: it contains the key that encrypts your data-source passwords.
Rarely needed, all optional:

| Setting | Default | What it does |
|---|---|---|
| `DIXI_DEFAULT_LANG` | browser | Language for people who have not chosen one: `en`, `vi`, `ja`, `ko` or `zh` |
| `DIXI_RETRY_MINUTES` | `5,15,45` | When a scheduled refresh that failed is tried again |
| `DIXI_EXPLORE_PER_MIN` | `30` | Queries one person may start in Explore per minute |
| `DIXI_ROWS_PER_MIN` | `60` | Questions one person may ask the detail tables of reports per minute |
| `DIXI_KEEP_REPLACED_DAYS` | `30` | How long a replaced version of a past period can be put back |
| `DIXI_COMPARE_MAX_MB` | `80` | Reports larger than this are published without the comparison of old and new numbers |

Every setting, with its default: [settings.md](settings.md).

**Store a copy of `DIXI_SECRET_KEY` in a secure location.** Without it, every saved connection must be entered again.

### 3.4 Second run: start Dixi

```bash
sudo ./install.sh
```

This run:

1. creates the first account **`admin`** with a random password (name-and-password sign-in),
2. starts Dixi, Caddy (HTTPS) and, if enabled, single sign-on,
3. waits until Dixi is healthy and prints the address and the admin password.

**Save the password immediately: it is printed only once.** Open `https://<DIXI_DOMAIN>/` and sign in as `admin`.
The first visit may take up to a minute while Caddy obtains the HTTPS certificate.

## 4. People and sign-in

Choose one of two methods in `.env` (`DIXI_AUTH`).

### Name and password (default: `DIXI_AUTH=basic`)

People are listed in `deploy/users.caddy`, one per line: `<name> <password hash>`. To add someone:

```bash
docker compose run --rm --no-deps caddy caddy hash-password --plaintext 'their-password'
# copy the output into a new line of deploy/users.caddy:   anna $2a$14$....
docker compose restart caddy
```

To remove a person, delete their line: they are signed out immediately, without a restart. A name becomes an email address
with `DIXI_BASIC_DOMAIN` (`anna` → `anna@example.com`); use that address when you grant access in Dixi.

People sign in on Dixi's own page, in your branding (**Settings → Branding**: name, logo, color). With **Keep me signed
in**, a session lasts 30 days; otherwise it lasts 12 hours or until the browser closes. Five wrong passwords for one name
lock that name for 15 minutes. **Sign out** is in the account menu. Dixi never stores passwords: Caddy checks each one
against `deploy/users.caddy` on an internal address that is not published.

### Single sign-on (Microsoft Entra ID, Google, Okta, any OIDC provider)

1. Register an application with your identity provider, redirect URI `https://<DIXI_DOMAIN>/oauth2/callback`.
2. In `.env`:

   ```ini
   DIXI_AUTH=sso
   COMPOSE_PROFILES=caddy,sso
   DIXI_USER_HEADER=x-auth-request-email
   DIXI_LOGOUT_URL=/oauth2/sign_out?rd=/
   OAUTH2_PROXY_PROVIDER=oidc
   OAUTH2_PROXY_OIDC_ISSUER_URL=https://login.microsoftonline.com/<tenant-id>/v2.0
   OAUTH2_PROXY_CLIENT_ID=<client id>
   OAUTH2_PROXY_CLIENT_SECRET=<client secret>
   OAUTH2_PROXY_COOKIE_SECRET=<python3 -c "import os,base64;print(base64.urlsafe_b64encode(os.urandom(32)).decode())">
   OAUTH2_PROXY_EMAIL_DOMAINS=example.com
   ```

   Google: issuer `https://accounts.google.com`. Okta: `https://<your-org>.okta.com`.
3. Run `sudo ./install.sh` again. Everyone with an email address in `OAUTH2_PROXY_EMAIL_DOMAINS` can sign in;
   access is still granted per report inside Dixi.

The sign-in page is Dixi's, in your branding, with a **Sign in with Microsoft / Google / …** button (the name is taken
from `OAUTH2_PROXY_PROVIDER_DISPLAY_NAME`, or from the provider if this is not set). The sign-in itself takes place at your
provider.

### Access to reports

Signing in only confirms a person's identity. Inside Dixi, a new report is visible to admins only until you
grant access (per report, per person or group). Root admins come from `ADMIN_EMAILS`; more admins can be
added in **Access → People & groups**: open the person and click **Make admin**.

## 5. First steps in Dixi

1. **Connections**: add a data source (PostgreSQL, MySQL, SQL Server, Oracle, ClickHouse, BigQuery, Snowflake,
   Databricks, Redshift, Athena, Trino, files on S3 / Google Cloud Storage, Google Sheets, Excel 365, CSV/JSON link), then click **Test & save**. Setup for each type:
   [connect-your-data.md](connect-your-data.md). For “Sign in with Microsoft / Google / Databricks”, first follow [sign-in-connections.md](sign-in-connections.md).
2. **Library → + Add → Report**: upload a finished HTML report, or a report package that refreshes on a schedule.
3. **Access**: give people or groups access to each report. **Workspaces** group reports for a team.
4. Optional: **Share links** for people without an account, **Telegram delivery**, **Data entry** (file uploads and forms).
5. **Settings → Branding**: your app name, organization name, main color, top bar, logo and favicon. Saved in the
   data folder, so upgrades and backups keep it. `APP_TITLE` and `DIXI_ORG_NAME` in `.env` are used only as defaults.

![The Health page: what needs attention, and the state of every report](img/health.png)

## 6. Public addresses

These paths are reachable **without** signing in, each with its own protection. The bundled Caddy
configuration already handles them; if you use your own reverse proxy (section 7), keep the same rules.

| Path | Purpose | Protection |
|---|---|---|
| `/s/<token>` | Share links | The token grants access; links expire and can be revoked |
| `/f/<token>` | Public form links | The token only allows adding a row to one table |
| `/mcp`, `/oauth/token`, `/oauth/register`, `/oauth/revoke`, `/.well-known/oauth-*`, `/.well-known/openid-configuration` | Connector for Claude / ChatGPT (MCP + OAuth 2.1) | Bearer token per person; can be disabled with `DIXI_MCP=0` |

Everything else requires sign-in.

## 7. Using your own reverse proxy instead of Caddy

If the server already runs nginx, Apache or a load balancer on ports 80/443:

1. In `.env`: `COMPOSE_PROFILES=` (empty, so that Caddy is not started). Dixi listens on `127.0.0.1:8324`
   (`DIXI_APP_PORT`).
2. Your proxy must, for every signed-in request: authenticate the user, then send the user's name or email address
   in `X-Remote-User` **and** the secret from `.env` in `X-Dixi-Proxy-Secret`. It must **remove** these two
   headers (and `X-Dixi-User`, `X-Dixi-Sig`) from what the browser sends. Example for nginx:

   ```nginx
   location / {
       auth_basic "Dixi"; auth_basic_user_file /etc/nginx/dixi.htpasswd;   # or your SSO
       proxy_pass http://127.0.0.1:8324;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_set_header X-Remote-User $remote_user;
       proxy_set_header X-Dixi-Proxy-Secret "<DIXI_PROXY_SECRET from .env>";
       proxy_set_header X-Dixi-User ""; proxy_set_header X-Dixi-Sig "";
       client_max_body_size 80m;
       proxy_read_timeout 300s;
   }
   location ~ ^/(s|f)/ {                     # public paths (section 6): no sign-in, no secret
       proxy_pass http://127.0.0.1:8324;
       proxy_set_header Host $host;
       proxy_set_header X-Remote-User ""; proxy_set_header X-Dixi-Proxy-Secret "";
       proxy_set_header X-Dixi-User ""; proxy_set_header X-Dixi-Sig "";
   }
   ```

   Add the MCP paths from section 6 the same way as `/s/` if you want the Claude / ChatGPT connector.

Always set the proxy secret. Without it, any other process on the server could impersonate a user.

## 8. Upgrade

In the folder you installed from (`dixi/src`):

```bash
git pull
./install.sh
```

If you installed one version (`git clone --branch v…`), `git pull` has nothing to follow. Use `git fetch --tags` and
`git checkout v<new version>` instead, then `./install.sh`.

The installer rebuilds the image and restarts the **same** installation. Your settings (`.env`), sign-in list
(`deploy/users.caddy`) and data volume are not touched, so reports, history and the address stay the same.
If the Docker Compose project name was not pinned (`COMPOSE_PROJECT_NAME` in `.env`), the installer pins it to `dixi`;
keep the same folder name until then, or the new version would start on an empty data volume.

Take a backup first (section 9): some versions change how data is stored. The current version is shown under
**Settings → About** and at `/_dixi/version`.

## 9. Backup and restore

**Automatic backups.** Every night at 02:30 Dixi saves the whole data volume to
`_backups/dixi-data-<date>-<time>.tar.gz` inside the volume and keeps the last 14. Admins see them under
**Settings → Backups**, can take one at any time (**Back up now**) and download any of them. A failed or missing
backup is reported on the **Health** page. Settings in `.env`: `DIXI_BACKUP_AT` (time, default `02:30`), `DIXI_BACKUP_KEEP`
(how many to keep, default `14`), `DIXI_BACKUP=0` to turn it off.

![Settings, Backups: the last backup, Back up now, and Download](img/backups.png)

These copies are stored on the **same disk** as Dixi. They protect against user errors, not against the loss of the server.

**Off-site copy (recommended).** Set these in `.env` and every backup is also uploaded to S3-compatible storage
(AWS S3, DigitalOcean Spaces, Backblaze B2, Wasabi, MinIO…):

```ini
DIXI_BACKUP_S3_ENDPOINT=https://sgp1.digitaloceanspaces.com
DIXI_BACKUP_S3_BUCKET=my-dixi-backups
DIXI_BACKUP_S3_KEY=...
DIXI_BACKUP_S3_SECRET=...
DIXI_BACKUP_S3_REGION=sgp1          # AWS: the bucket's region, e.g. ap-southeast-1
# DIXI_BACKUP_S3_PREFIX=dixi/       # folder inside the bucket
```

Use a key that can only **write** to that bucket, and set a **lifecycle rule** on the bucket to delete copies after
30–90 days. Dixi never deletes files from the bucket, so a stolen server key cannot be used to erase your off-site history.
**Settings → Backups** shows whether the last copy was uploaded; a failed upload is reported on the **Health** page.

**Store `DIXI_SECRET_KEY` separately.** The backup contains the connection passwords encrypted with that key. Store the key
in your password manager: without it, every connection password must be entered again after a restore.

What to back up:

1. **The data volume**: reports, every period, access, connections, logs.
2. **`.env`**, in particular `DIXI_SECRET_KEY` (keep it separately from the data backup).
3. **`deploy/users.caddy`** if you use name-and-password sign-in.

Back up (stop Dixi for a consistent copy, about a minute):

```bash
docker compose stop app
docker compose run --rm --no-deps --user 0 -v "$PWD:/backup" app tar czf /backup/dixi-data-$(date +%F).tar.gz -C /data .
chmod 600 dixi-data-*.tar.gz          # the backup holds every report: keep it private
docker compose start app
```

Restore onto a fresh installation (same `.env`). Put the backup file (a manual one, or one downloaded from
Settings → Backups) in the installation folder first. The command below empties the volume, including its
`_backups` folder:

```bash
docker compose stop app
docker compose run --rm --no-deps --user 0 -v "$PWD:/backup" app sh -c 'find /data -mindepth 1 -delete && tar xzf /backup/<backup file>.tar.gz -C /data && chown -R node:node /data'
docker compose start app
```

Restore one settings file, for example when **Health** says that `grants.json` (who may open which report) was damaged and has no copy. The other
files stay as they are; changes made to this file after the backup are lost:

```bash
docker compose stop app
docker compose run --rm --no-deps --user 0 -v "$PWD:/backup" app sh -c 'cd /data && f=$(tar tzf /backup/<backup file>.tar.gz | grep -E "^(\./)?_data/grants\.json$") && tar xzf /backup/<backup file>.tar.gz "$f" && chown node:node "$f"'
docker compose start app
```

## 10. Security checklist

- [ ] `DIXI_SECRET_KEY` and `DIXI_PROXY_SECRET` are set (install.sh does this) and `.env` is readable by root only.
- [ ] Only ports 80 and 443 are open from outside; Dixi's own port stays on `127.0.0.1`.
- [ ] Data sources use **read-only** accounts with the least access needed.
- [ ] `ADMIN_EMAILS` lists at least two people.
- [ ] Backups run regularly and `DIXI_SECRET_KEY` is stored outside the server.
- [ ] The server's operating system and Docker receive security updates.

## 11. Troubleshooting

| Symptom | Fix |
|---|---|
| The browser shows a certificate error, or `docker compose logs caddy` reports *challenge failed* | `DIXI_DOMAIN` must point to this server and ports 80 and 443 must be reachable from the internet. |
| The sign-in page reappears after sign-in / “Wrong name or password” | Name-and-password: check the line in `deploy/users.caddy` and `docker compose restart caddy` (a new person needs the restart). “Sign-in is temporarily unavailable”: caddy is not running; run `docker compose up -d`. SSO: check the redirect URI registered with your provider. |
| *“Not signed in”* after signing in | `DIXI_PROXY_SECRET` differs between your proxy and `.env`, or the proxy does not send `X-Remote-User`. |
| People read *Dixi is busy: too many queries are running at the same time* | Raise `DIXI_MEM_LIMIT` (e.g. `2g`) in `.env` and run `./install.sh`, or schedule large refreshes outside working hours. |
| A report rebuild stops with *out of memory* | Raise `DIXI_MEM_LIMIT` (e.g. `2g`) in `.env` and run `./install.sh`, or reduce the data in the report's SQL. |
| *“The change was not saved”* | Dixi could not write to the data folder, so the earlier setting stays. **Health** names the file and the reason. Usually the disk is full: `df -h`. |
| **Health** says *The file … was damaged* | Dixi put the file aside. If it says that it uses the copy of the last save, check the disk of the server. If there was no copy, restore the file (section 9). Until then only admins can open reports if the file is `grants.json`. |
| Other problems | Run `docker compose ps` and `docker compose logs --tail 100 app`, and send the output to support. |

## 12. Uninstall

```bash
docker compose down          # stops and removes the containers; data is kept
docker compose down -v       # ALSO deletes all data — make a backup first
docker image rm dixi:<version> caddy:2.11.9-alpine quay.io/oauth2-proxy/oauth2-proxy:v7.15.6
```

Then delete the installation folder: it holds `.env` (with the secret key) and the sign-in list.

## Next

- See that everything works, and get a message when it does not: [maintain-dixi.md](maintain-dixi.md)
- Connect your data: [connect-your-data.md](connect-your-data.md)
- Give people their roles: [who-can-do-what.md](who-can-do-what.md)

## Support

Send the output of `docker compose ps`, `docker compose logs --tail 200 app` and the version shown in Settings → About
with your question in [GitHub Discussions](https://github.com/dixi-labs/dixi/discussions) or a GitHub issue. Never send `.env`.
