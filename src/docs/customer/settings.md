# Settings in .env

Look up every setting that is made on the server, as environment variables in the file `.env`. Most installations need only the first table.

**For** the person who runs the server. **You need** access to the folder `dixi/src`. What can be set in the browser, such as branding, topics and approvals, is under
**Settings** in Dixi: see [maintain-dixi.md](maintain-dixi.md#the-settings-page).

## Change a setting

1. Open the file `.env` in the folder you installed from. `.env.example` next to it holds every line with a comment.
2. Change the line, or remove the `#` in front of it. Write no spaces around `=`.
3. Run `./install.sh` again. It starts Dixi with the new settings and keeps the data.
4. Check: Dixi opens, and **Health** shows nothing new under **Needs attention**.

`.env` holds secrets. Never send it to anybody, and never commit it to git.

## The first settings

| Setting | Default | What it does |
|---|---|---|
| `DIXI_DOMAIN` | | The address people open, e.g. `dixi.example.com`. It must point to this server |
| `DIXI_ORG_NAME` | | Your organization. Shown in “Everyone at …” when sharing |
| `DIXI_EMAIL_DOMAINS` | any | Email domains that can be given access, separated by commas |
| `ADMIN_EMAILS` | | The first admins. They cannot be removed in Dixi. Name at least two |
| `DIXI_BASIC_DOMAIN` | | With name-and-password sign-in, `anna` becomes `anna@` this domain |
| `DIXI_TZ` | | Your time zone by name, e.g. `Europe/Berlin`. It follows daylight saving time |
| `DIXI_TZ_OFFSET_MIN` | `420` | Without `DIXI_TZ`: minutes from UTC |
| `DIXI_DEFAULT_LANG` | browser | Language for people who have not chosen one: `en`, `vi`, `ja`, `ko` or `zh` |
| `APP_TITLE` | `Dixi` | Name in the top bar. **Settings → Branding** wins over it |

## Secrets

| Setting | What it does |
|---|---|
| `DIXI_SECRET_KEY` | Encrypts what Dixi has to store: passwords and sign-ins of connections, tokens of Telegram bots, addresses of Slack and Teams channels, the key of your AI provider, and share links. **Keep a copy outside the server.** If it is lost or changed, the passwords, tokens, addresses and the AI key must be entered again. Share links keep working, but cannot be copied again |
| `DIXI_PROXY_SECRET` | Proves to Dixi that a request comes from your sign-in proxy. Without it, another program on the server could pretend to be a user |

`install.sh` creates both. To make one yourself: `openssl rand -hex 32`.

Two more names appear in the code. Most installations never set them:

| Name | What it does |
|---|---|
| `DIXI_IDENTITY_KEY` | Signs who the viewer is, between the sign-in part of Dixi and the rest. Dixi makes a new one at every start and never stores it. Do not set it: a value in `.env` is replaced |
| `DATABRICKS_CLIENT_SECRET` | With `DATABRICKS_HOST` and `DATABRICKS_CLIENT_ID`: signs in to Databricks as a service principal. Only for report packages with their own query code, and for keeping copies of reports on a Databricks volume (`DBX_VOLUME`). Query code in such a package can read it, so give the service principal read access only to what reports need. Connections you add in Dixi do not use it: they store their own sign-in |

## Sign-in

How to set up each way: [install.md](install.md#4-people-and-sign-in).

| Setting | Default | What it does |
|---|---|---|
| `DIXI_AUTH` | `basic` | `basic` = name and password, `sso` = single sign-on |
| `COMPOSE_PROFILES` | `caddy` | The services that start: `caddy`, or `caddy,sso`. Empty when you use your own proxy |
| `DIXI_USER_HEADER` | `x-remote-user` | The header with the person's name. With single sign-on: `x-auth-request-email` |
| `DIXI_LOGOUT_URL` | automatic | Where **Sign out** leads |
| `DIXI_LOGIN_URL` | none | Where the **Sign in** button for guests leads |
| `DIXI_GUEST_USER` | none | Opens a public page without sign-in. Guests only view what is shared with everyone |
| `OAUTH2_PROXY_PROVIDER`, `OAUTH2_PROXY_OIDC_ISSUER_URL` | | Your identity provider |
| `OAUTH2_PROXY_CLIENT_ID`, `OAUTH2_PROXY_CLIENT_SECRET` | | The app you registered with it |
| `OAUTH2_PROXY_COOKIE_SECRET` | | A random string that protects the session |
| `OAUTH2_PROXY_EMAIL_DOMAINS` | | Who may sign in, by email domain |

## Share links

| Setting | Default | What it does |
|---|---|---|
| `DIXI_SHARE` | `1` | `0` turns share links off: all of them stop working |
| `DIXI_SHARE_MAX_DAYS` | `90` | The longest time a link can last |
| `DIXI_SHARE_URL` | address of Dixi | The start of the links, if they use another address |
| `DIXI_PUBLIC_URL` | `https://` + `DIXI_DOMAIN` | The address in emails and channel messages |

## Email

Your own mail server, or a mail service. Used for reports by email, requests for access and messages about drafts.

| Setting | Default | What it does |
|---|---|---|
| `DIXI_SMTP_HOST` | | e.g. `smtp.example.com`. Without it Dixi sends no email |
| `DIXI_SMTP_PORT` | `587` | `587` = STARTTLS, `465` = TLS from the start |
| `DIXI_SMTP_USER`, `DIXI_SMTP_PASS` | | The account |
| `DIXI_SMTP_FROM` | | The sender, e.g. `Dixi <reports@example.com>`. Required |
| `DIXI_SMTP_SECURE` | by port | `1` = TLS from the start on another port |
| `DIXI_SMTP_TLS_VERIFY` | `1` | `0` only for a server with a self-signed certificate |

## Backups

How backup and restore work: [install.md](install.md#9-backup-and-restore).

| Setting | Default | What it does |
|---|---|---|
| `DIXI_BACKUP` | `1` | `0` turns the nightly backup off |
| `DIXI_BACKUP_AT` | `02:30` | When it runs |
| `DIXI_BACKUP_KEEP` | `14` | How many stay on the server |
| `DIXI_BACKUP_S3_ENDPOINT`, `DIXI_BACKUP_S3_BUCKET` | | Also copy each backup to this storage |
| `DIXI_BACKUP_S3_KEY`, `DIXI_BACKUP_S3_SECRET` | | A key that may only write to the bucket |
| `DIXI_BACKUP_S3_REGION` | `us-east-1` | The region of the bucket |
| `DIXI_BACKUP_S3_PREFIX` | `dixi/` | The folder in the bucket |

## Connections and sign-in with Microsoft, Google, Databricks

How to register the apps: [sign-in-connections.md](sign-in-connections.md).

| Setting | Default | What it does |
|---|---|---|
| `DIXI_CONNECTIONS_BY` | `editors` | Who may add connections: `admins`, `editors` or `everyone` |
| `DIXI_MS_CLIENT_ID`, `DIXI_MS_CLIENT_SECRET` | | “Sign in with Microsoft” |
| `DIXI_MS_TENANT` | `organizations` | Your tenant ID, to allow only accounts of your organization |
| `DIXI_MS_AUTHORITY`, `DIXI_GRAPH_URL` | public cloud | Addresses of a national cloud |
| `DIXI_GOOGLE_CLIENT_ID`, `DIXI_GOOGLE_CLIENT_SECRET` | | “Sign in with Google” |
| `DIXI_DBX_OAUTH_CLIENT_ID`, `DIXI_DBX_OAUTH_CLIENT_SECRET` | | “Sign in with Databricks” |
| `DIXI_DBX_OAUTH_HOSTS` | | Workspaces under your own domain that may use it, e.g. `data.example.com,.lake.example.com`. Addresses of Databricks need no entry |
| `DIXI_FOLDER_MAX_FILES`, `DIXI_FOLDER_MAX_MB` | `500`, `500` | The most files and megabytes one folder in [SharePoint](connect-excel-365.md) may hold |
| `DIXI_FILES_MAX_MB` | `2048` | The most megabytes one query may load from [S3 or Google Cloud Storage](connect-s3-files.md) |
| `DIXI_FILES_MAX_FILES` | `10000` | The most files below the folder of such a connection |
| `DIXI_FILES_KEEP_MB` | `5120` | Megabytes of copies kept per connection |
| `DIXI_FILES_MEMORY_MB` | `384` | Memory for reading the files |
| `DIXI_FILES_DIR` | in the data folder | Where the copies are kept |

## Memory and limits

What the memory limit means for people: [install.md](install.md#2-requirements).

| Setting | Default | What it does |
|---|---|---|
| `DIXI_MEM_LIMIT` | `1g` | Memory of the whole app. Raise it when people read *Dixi is busy* |
| `DIXI_WORK_MEM_MB` | the rest | Megabytes for queries and refreshes together. Wins over the Health page |
| `DIXI_EXPLORE_PER_MIN` | `30` | Queries one person may start in Explore per minute |
| `DIXI_RETRY_MINUTES` | `5,15,45` | When a scheduled refresh that failed is tried again |
| `DIXI_KEEP_RUNS_DAYS` | `14` | How long every run of a day is kept. After that, the last run of the day |
| `DIXI_KEEP_REPLACED_DAYS` | `30` | How long a replaced version of a past period can be put back |
| `DIXI_COMPARE_MAX_MB` | `80` | Reports larger than this are published without the comparison of old and new numbers |

## AI

| Setting | Default | What it does |
|---|---|---|
| `DIXI_AI_IDLE_DAYS` | `90` | An AI connection stops when its person has not opened Dixi for this many days. `0` = no limit |
| `DIXI_MCP` | `1` | `0` turns off the connection for Claude, ChatGPT and other AI apps |
| `DIXI_OAUTH_REDIRECT_HOSTS` | `claude.ai,` `claude.com,` `chatgpt.com` | Web addresses an AI app may return to after a person signs in. Setting it replaces the default |
| `DIXI_AI_PROVIDER`, `DIXI_AI_KEY`, `DIXI_AI_MODEL` | | The [AI assistant](ai-assistant.md) beside reports. Usually set in the browser; these lines win |
| `DIXI_AI_BASE_URL`, `DIXI_AI_HOSTS` | | An AI server of your own, and the addresses in your network that are allowed |

## Reports and packages

| Setting | Default | What it does |
|---|---|---|
| `DIXI_EDITOR_PACKAGES` | `0` | `1` lets editors upload and publish packages that run code on the server. This makes them equal to admins |
| `DIXI_PACKAGE_SANDBOX` | `1` | `0` lets the code of a package read more than its own files. Only for packages you trust |
| `DIXI_REPORT_TRUSTED` | none | Codes of reports that may use the storage of the browser |
| `DIXI_FRAME_ANCESTORS` | none | Pages that may show Dixi inside them, e.g. `https://intranet.example.com` |
| `DIXI_POWERED_BY` | on | `off` hides “Powered by Dixi” on report pages, share links and emails |
| `DIXI_EXTENSIONS` | | Path of an optional extension: see [the guide for developers](https://usedixi.com/docs/extensions) |

## Network and server

| Setting | Default | What it does |
|---|---|---|
| `DIXI_HTTP_PORT`, `DIXI_HTTPS_PORT` | `80`, `443` | The ports of the web server |
| `DIXI_APP_PORT` | `127.0.0.1:8324` | The port for your own proxy |
| `DIXI_DATA` | `dixi-data` | The Docker volume, or a folder on the server, that holds all data |
| `COMPOSE_PROJECT_NAME` | `dixi` | The name of the installation in Docker. Do not change it later: Dixi would start empty |
| `HTTPS_PROXY` | none | A proxy for the queries to your sources, if the server reaches the internet only through one |
| `DIXI_WEBHOOK_HOSTS` | none | Your own chat servers that accept Slack webhooks, such as Mattermost |
| `DIXI_UPDATE_CHECK` | `1` | `0` stops the daily look for a new version |

## Common problems

| Problem | What to do |
|---|---|
| A change has no effect | Run `./install.sh` again. A setting under **Settings** may win: branding, or the memory limit when `DIXI_WORK_MEM_MB` is not set. |
| Dixi does not start after a change | Run `docker compose logs --tail 100 app`. Undo the last change in `.env` and start again. |
| Every connection fails after a move to another server | `DIXI_SECRET_KEY` is not the old one. Copy it from the old `.env`. |

## Next

- Install, upgrade, restore: [install.md](install.md)
- What needs attention today: [maintain-dixi.md](maintain-dixi.md)
