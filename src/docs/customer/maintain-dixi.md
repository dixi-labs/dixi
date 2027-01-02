# Monitor and maintain Dixi

Five minutes a week keep an installation healthy: read one page, look at the backups, and install new versions.

**For** admins. **You need** an admin account, and access to the server for backups and upgrades.

## Read the Health page

**Needs attention** lists what failed: a refresh, a connection, a delivery, a backup, a metric that moved away from its reference figure. Each line says
what happened and where to fix it. When nothing is listed, nothing needs you.

![The Health page: what needs attention, and the state of every report](img/health.png)

**Get a message instead of looking.** Under **Alerts** on this page, tick **Send alerts** and choose a Telegram bot and chat. Dixi writes once when a problem occurs and once
when it is resolved. Bots are added under [Channels](schedule-a-report.md#send-to-telegram-slack-or-teams).

### Memory

**Server resources** shows the memory, the processor and the disk. **Memory for queries and refreshes** is the limit for everything Dixi runs at the same
time. Leave it empty: Dixi then uses what the server has. Enter a smaller number to keep memory free. When the limit is reached, new queries wait
for their turn, and whoever has the fewest running goes first, so one busy team does not hold up the others. If people often read *Dixi is busy*, raise
`DIXI_MEM_LIMIT`: see [install.md](install.md#2-requirements).

## Weekly check

1. **Health:** nothing under **Needs attention**.
2. **Settings → Backups:** the last backup is from last night, and the off-site copy arrived. How to set up and restore backups:
   [install.md](install.md#9-backup-and-restore).
3. **Library → Drafts:** nothing has been waiting for days.
4. **Settings → About:** is there a new version? Read the [release notes](release-notes.md), then [upgrade](install.md#8-upgrade).

## The Settings page

![Settings, Backups: the last backup, Back up now, and Download](img/backups.png)

| Part | What it does |
|---|---|
| **Backups** | The nightly backups of all data: make one now, download one |
| **Approvals** | Asks for a second person before numbers change: [publish-a-report.md](publish-a-report.md#ask-for-a-second-person-approvals) |
| **Topics** | The topics in use. Rename one everywhere, or remove it |
| **Branding** | Your name, main color, top bar, logo and favicon. Upgrades keep them |
| **Design of reports** | The DESIGN.md an AI follows and dashboards are drawn in: [design-reports.md](design-reports.md) |
| **Maps** | The areas for filled maps: see [Add a map](#add-a-map) |
| **AI assistant** | Your own account with an AI provider: [ai-assistant.md](ai-assistant.md) |
| **About** | The version that is running |

Settings that need a restart are in the file `.env` on the server: [settings.md](settings.md).

## Add a map

For charts that color your own areas, such as sales regions, provinces or store zones. Dixi has no borders of its own.

1. Get a GeoJSON file with the areas your data uses. It must hold areas (Polygon or MultiPolygon) with longitude and latitude (WGS 84), up to 10 MB and
   2,000 areas.
2. Open **Settings → Maps → Add a map** and select the file.
3. Select the property that holds the names of the areas. They must match the values in your data; case and accents do not matter.
4. Check the drawing, enter a name and click **Save**.

- Dixi keeps 20,000 points and only the names; other properties are not stored.
- Everyone who can explore data sees the names of all areas, so a map file must not hold confidential names. The values are restricted: a person
  limited to some rows sees only their own values.
- A report made from a dashboard contains the map. With row-level security, each person's file names only the areas they have rows of; the
  other areas are drawn without a name. After you change a map, create a new report draft.

## Remove old things

- **Reports nobody opens:** **Health → Usage** lists the views of each report. See [manage-reports.md](manage-reports.md#see-who-reads-it).
- **People who left:** remove their sign-in ([install.md](install.md#4-people-and-sign-in)), then look in **Connections** for one that uses their account.
- **Share links:** **Access → Reports**, filter **Has link**, lists the reports with an active link and when the next one ends. Click a report to see its links.
- **People who left:** **Access → People & groups** has the filters **Not seen for 90 days** and **Never signed in**. Open a person and click **Revoke access…**.

## Common problems

| Problem | What to do |
|---|---|
| A connection needs a new sign-in | The person's access has ended. Sign in again, or use a [fixed account](connect-your-data.md#before-you-add-a-connection). |
| *No backup for more than 2 days* | The disk may be full, or the server was off at night. Click **Back up now** and read the message. |
| The disk is nearly full | Turn **Snapshots** off where nobody needs earlier periods, and delete old periods. Keep fewer backups with `DIXI_BACKUP_KEEP`. |
| *The change was not saved* | Dixi cannot write to its data folder: see [install.md](install.md#11-troubleshooting). |

## Next

- Every setting in `.env`: [settings.md](settings.md)
- Roles, and what stays your job: [who-can-do-what.md](who-can-do-what.md)
