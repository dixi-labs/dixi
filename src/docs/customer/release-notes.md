# Release notes

What changed in each version. Read the notes of every version between yours and the new one **before** you upgrade: they say what to check, and
whether a backup comes first.

- **Your version** is under **Settings → About**, and at `https://<your Dixi address>/_dixi/version`.
- **How to upgrade:** [install.md](install.md#8-upgrade). Take a backup first: **Settings → Backups → Back up now**, then download it.

## 1.11.0 — 2 January 2027

**Before you upgrade:** no new settings, and nobody gains or loses access. The pages under **Access** look different: the table below says where each one is now, so
tell your admins and report owners. Coming from 1.8.2 or earlier? Version 1.8.3 closes two security gaps, so upgrade soon and read its notes too. Take a backup, as
always.

**Access: three tabs instead of six**
- **People & groups:** click a person and see everything in one panel: which reports they open, where the access comes from, and which rows they see. This replaces
  **Check access** and **Check a person**. **＋ Add person** gives access to several reports and groups at once.
- **Reports:** one line per report: who can open it, its share links, what limits its rows, and who would see it empty. Share links are now made and revoked on the
  **Sharing** tab of the report.
- **Row rules:** the table of row-level security. Files, the database sync and the download are under **Import / export**, the levels under **Dimensions**.
- **History** is one button for every change of access, and now also lists changes of reports, groups and admins. Those are recorded from this version on.
- Report owners who are not admins see **Reports** only, with their own reports and links.
- Saved addresses still work.

| You look for | It is now in |
|---|---|
| Admins | **People & groups**, filter **Role: Admin** |
| Groups | **People & groups → Groups** |
| Share links | **Reports**, filter **Has link**, or the **Sharing** tab of the report |
| By report | **Reports** |
| Row-level security | **Row rules** |

## 1.10.0 — 2 January 2027

**Before you upgrade:** nobody gains or loses access, and the reports you already have do not change. There are four new settings for the new Detail table, all with
a default: see `DIXI_ROWS_…` in [settings.md](settings.md). Coming from 1.8.2 or earlier? Version 1.8.3 closes two security gaps, so upgrade soon and read its notes
too. Take a backup, as always.

**Detail table: single rows of a large table, in a report**
- **Dashboard builder → Add chart → Detail table** shows the orders, deliveries or customers behind a chart, out of millions of rows. The rows stay in your
  database, which is asked when a reader opens, filters or sorts the table. The report file does not grow.
- Row-level security of the report also limits the table. Readers must be signed in.
- Each question is a query on your database. One person can ask 60 a minute, and one report 5,000 a day; you can change both. See [build-reports.md](build-reports.md#show-the-single-rows-of-a-large-table).

## 1.9.0 — 2 January 2027

**Before you upgrade:** no new settings, and nobody gains or loses access. Dashboards and reports you already have keep their colors. Coming from 1.8.2 or earlier?
Version 1.8.3 closes two security gaps, so upgrade soon and read its notes too. Take a backup, as always.

**Seven looks, in light and in dark, and your own DESIGN.md**
- **Theme** in the Dashboard builder has looks: the page, the cards, the words and the chart colors in one choice, always light, always dark, or as the device of
  the reader. Besides the look of Dixi there are Harbor, Paper, Forest, Clay, Graphite and Plum. In these six, **every two chart colors are easy to tell apart for
  color-blind readers**.
- An admin can keep a **DESIGN.md** in **Settings → Design of reports**. An AI reads it before it builds a page, and dashboards and reports with the look **Company**
  take its colors. Dixi shows what it reads, and names colors that are hard to see or look alike. See [design-reports.md](design-reports.md).
- A report with a declared page has "theme", and a report made from a dashboard keeps the look of the dashboard. Dashboards and reports you already have do not change.

## 1.8.3 — 2 January 2027

**Before you upgrade:** this version closes two security gaps, so upgrade soon. No new settings are needed, and nobody gains or loses access. Coming from 1.8.0 or
earlier? Read the notes of 1.8.1 too. Take a backup, as always.

**Security: pages that cannot contact other addresses**
- Drafts, apps and reports sent by an AI now always open inside a frame of Dixi, also from a share link. Chrome and Edge could load an address in advance
  for such a page, with data in it, when it was open in a tab of its own. Addresses, links and bookmarks stay the same. Print with Ctrl+P or with **Print** in Dixi.
- A page with `speculationrules` is refused when an AI or the `dixi` command sends it, as one with `preconnect`.

**Security: files made to be slow**
- An old export or a Power BI project that somebody made on purpose to be slow can no longer hold up Dixi.

## 1.8.2 — 1 January 2027

**Before you upgrade:** no new settings, and nobody gains or loses access. Coming from 1.8.0 or earlier? Version 1.8.1 closes a security gap, so upgrade soon and
read its notes too. Take a backup, as always.

**Library: Published and Drafts**
- Below **All · Reports · Apps** there are two tabs: **Published**, what readers see, and **Drafts**, what waits to be checked and published. A dot on **Drafts** says
  that one is waiting. Somebody without drafts sees neither.

## 1.8.1 — 1 January 2027

**Before you upgrade:** this version closes a security gap, so upgrade soon. No new settings are needed, nobody gains or loses access, and reports that are already
published stay as they are. Take a backup, as always. Coming from 1.6.0 or earlier? Read the notes of 1.7.0 too.

**Drafts and reports sent by an AI cannot contact other addresses**
- Until now a page written by an AI could load something from another website, and so send data there as soon as somebody opened the draft. Dixi now
  blocks this in every draft, and in every report that a connected AI, an AI chat or the `dixi` command sends from this version on, also in share links.
- **Reports that are already published do not change.** They keep the fonts and pictures they load from the web. **✎** in **Manage** names the addresses.
- When an AI or the `dixi` command sends a new version of such a report, its page is blocked too. The **Publish** dialog names the addresses. Put the files into the
  page, or let an admin enter the address under **✎ → Allowed addresses**, which reports now have as well. See
  [publish-a-report.md](publish-a-report.md#pages-that-use-other-addresses).
- A page with WebRTC or `<link rel="preconnect">` is refused when it is sent this way, because browsers do not let Dixi block those. Remove them from
  the page and send it again.

**Check what of a Power BI report moves to Dixi**
- **Library → ＋ Add → Report → Move from another tool → Power BI**: select the folder of the report saved as a Power BI project (`.pbip`). Dixi lists its
  charts, formulas, tables and security roles, says which move over and which need work, and gives one answer: good fit, fits with changes, or keep it in Power BI.
- Nothing is kept until you continue. Then **Request for AI** contains the old formulas, so the AI does not have to guess a definition.
- The copy of the data inside the folder is not uploaded. See [move-a-report.md](move-a-report.md).

**Templates you bought on usedixi.com**
- **Library → ＋ Add → Report → Add a template I bought**, for admins: enter the e-mail address and the code from your order. An HTML report arrives as a draft,
  a dashboard in Dashboard builder. See [use-a-template.md](use-a-template.md#buy-a-template), a new guide.
- Dixi calls usedixi.com only when an admin presses a button there. `DIXI_TEMPLATE_SOURCE=off` in `.env` takes it away.
- A template that was bought says for whom, in the Dashboard Builder and at the end of the page. Dixi never blocks one because of it.

## 1.8.0 — 1 January 2027

**Before you upgrade:** no new settings, and nobody gains or loses access. The menu looks different, so tell the people who use Dixi where things are now: the
table below says it. Take a backup, as always. Coming from 1.6.0 or earlier? Read the notes of 1.7.0 too.

**A shorter menu**
- Twelve items instead of eighteen, in three groups: **Content**, **Data** and **System**. Every page is still there, and saved addresses still work.

| You look for | It is now in |
|---|---|
| People, Groups, Share links | **Access**, as tabs. The list by report, row-level security and admins are there too |
| Channels | **Schedules → Channels** |
| Usage | **Health → Usage** |
| Chart gallery | **Dashboard builder → ＋ Add chart → Chart gallery** |
| **✦ Build with AI** in the Library | **Library → ＋ Add → Build with AI** |
| Data scopes | **Access → Row-level security**. Same page, same rules, one name |

- **Library:** the tabs are **All · Reports · Apps**. Drafts have no tab of their own any more: they stand first in the tab of their type, under **Drafts**.
- **Dashboard builder** opens on the dashboards you saved. Without any, it opens on the templates.
- **Explore:** after **Add to dashboard**, one click opens the dashboard.
- **Dashboard Builder:** after **Save version**, **Make report draft** is one click away. The button **Library** is now called **Open**.

## 1.7.1 — 31 December 2026

**Before you upgrade:** two fixes in the Dashboard Builder, no new settings. Coming from 1.6.0 or earlier? Read the notes of 1.7.0 too.

- **Theme:** **Company** stays off until you set a brand color. In 1.7.0 it could be picked before that, and it painted the charts in the violet of Dixi.
- **The bar at the top** fits a window between 900 and 1,240 pixels wide. **Save version** was cut off at the right edge.

## 1.7.0 — 31 December 2026

**Before you upgrade:** no new settings, and your dashboards and reports stay as they are. Take a backup, as always. Update the Dixi plugin for Claude to 1.7.4, so that an
AI keeps the places of the charts when it changes a dashboard. Coming from 1.5.1 or earlier? Read the notes of 1.5.2 too: it closes security holes.

**Format a chart**
- **Format** in the toolbar, or **Enter** on a chart: highlight a value, add a reference line, and set labels, legend, numbers, axis and main color.
- **Copy format** and **Paste format** carry it to other charts. **Reset** puts a chart back.
- A highlight never shows a name to somebody who may not see its rows.

See [Format a chart](build-reports.md#format-a-chart).

**A theme for the whole dashboard**
- **Theme** in the bar of the Dashboard Builder: six sets of colors, one of them safe for color-blind readers and one from your brand color, three sizes
  of text, one font, and the border and corners of the cards.
- Dashboards without a theme look as before.
- Numbers in the pale cells of a heat table can now be read on a dark page.

See [A theme for the whole dashboard](build-reports.md#a-theme-for-the-whole-dashboard).

**A chart stays where you drop it**
- **Drop a chart anywhere:** below just one chart, in a free place, or in a new last row. Before, the charts always filled the rows from left to right.
- **An outline shows the place and the size** while you drag, and the other charts make room at once.
- View, the downloaded .html and the report draft show the same places.
- **Clicking and dragging in a chart no longer selects its words** while you edit. In View you can still copy them.

**Good to know**
- Existing dashboards and reports do not change. Dixi works out the places from the old order when you open one, and saves them with the next version.

## 1.6.0 — 30 December 2026

**Before you upgrade:** no new settings, and your dashboards and reports stay as they are. Take a backup, as always. Update the Dixi plugin for Claude to 1.7.3 if an
AI should continue drafts that have pages or filters. Coming from 1.5.1 or earlier? Read the notes of 1.5.2 too: it closes security holes.

**New in the Dashboard Builder: a complete report without an AI**
- **Filters for readers.** The block **Filter** is now a real one: a period, or a list of values with a search. It works in the dashboard and in the report made
  from it, and the numbers are calculated again on the page.
- **Pages.** Click **＋ Add page**. Readers see tabs.
- **Big numbers** can show the change against last year or the previous period, and a trend line: **Big number ▾** in Explore.
- **Timeline (Gantt)** draws tasks from their start and end dates.

See [Start from charts you made yourself](build-reports.md#start-from-charts-you-made-yourself).

**Moving and resizing charts is easier**
- **Undo** and **Redo**: Ctrl+Z, Ctrl+Shift+Z and two buttons, for the last 100 steps. **Remove** no longer asks first.
- **Drag a chart by its whole header**, with a mouse, a pen or a finger. A line shows where it will stand, and a row is never broken up.
- **Resizing works in a normal laptop window.** Before, the handles were missing below about 1,130 pixels.
- **A new toolbar** above the chart: a menu with widths, **Fill row** and **Duplicate**.
- **Keys** for the selected chart: arrows, Shift and arrows, Delete, Ctrl+D.

See [Move and resize the charts](build-reports.md#move-and-resize-the-charts).

**Good to know**
- Existing dashboards and reports do not change. A **Filter** block that you placed before was a picture: click it and select a field, or remove it.
- A header block shows the tabs in its note only as a picture. Use pages instead.

## 1.5.2 — 28 December 2026

**This version closes security holes. Upgrade soon**, above all when people who are not admins have the Editor role. The details follow once
installations had time to upgrade.

**Before you upgrade**
- **Editors change queries only on connections they may use.** An editor who sends a changed report as a draft may change the page, the texts and the dates of any
  report they edit. New or changed SQL needs the connection to be shared with them (**Connections → Share**). If your editors change SQL, share the connections first.
- **AI connections end when nobody uses Dixi behind them.** A token for Claude, ChatGPT or `dixi.mjs` stops when its person has not opened Dixi for 90 days, and at once
  when they are removed from `users.caddy` or an admin clicks **People → Revoke access**. Change the 90 days with `DIXI_AI_IDLE_DAYS`.
- **`DIXI_SECRET_KEY` is required to save a connection, a bot or a channel.** `install.sh` sets it since the first version. What is stored already keeps working.
- **Replace `docker-compose.yml` and the files in `deploy/`** with those of the new package, as in every upgrade. The containers now run with a read-only file system
  and without privileges. Dixi writes only to its data folder.
- “Sign in with Databricks” works with addresses of Databricks. For a workspace under your own domain, set `DIXI_DBX_OAUTH_HOSTS`.

**Security**
- A package can no longer tell the server which file or statement a query runs: only the files of the package count. SQL is checked the way each database reads it.
- Drafts are not shown to people without an account. The draft of an editor who sees only some rows is shown to people who see all of them.
- Connections of people who are not admins cannot reach your internal network, whatever the address looks like or redirects to.
- Access can be given only to the allowed email domains, also by e-mail schedule. A schedule stops when the person who made it may no longer edit the report.
- Viewers and guests no longer receive the addresses of the people who work on a report.
- Text cells that start like a formula are exported to CSV as text.

**Changed**
- **The guides are sorted by task.** The long *user guide* and *Connecting your data* are now short pages, each about one thing: explore, choose a chart, share, refresh,
  schedule, and one page for each type of data source. Every guide says who it is for, what you need, how to check the result, and what to do when it fails.
  The **?** in the top bar opens the page that fits. Old links and bookmarks lead to the new pages.
- **New guides:** *Create a model*, *Settings in .env* with every setting in one table, *Monitor and maintain Dixi*, and share links in *Share a report*.
- *Try Dixi on a laptop* is now part of *Quick start*.

## 1.5.1 — 27 December 2026

One fix: no new settings, and nothing to change after the upgrade. **If you run 1.5.0, upgrade.** Coming from 1.4.0 or earlier? Read the notes of 1.5.0 too.

- **Refreshes no longer stop after a draft is published.** In 1.5.0, publishing or withdrawing a draft while Dixi was still comparing its numbers left the
  memory of that comparison reserved. On a server with 1 GB no refresh started any more until Dixi was restarted. The memory now comes back at once.

## 1.5.0 — 27 December 2026

**Before you upgrade:** the new settings are optional, and your stored data stays as it is. On a server with 1 GB, large refreshes may now run one after
another instead of at the same time, see *Fixed*. Update the Dixi plugin for Claude to 1.7.2 if an AI should continue drafts.
Coming from 1.3.1 or earlier? Take a backup and read the notes of 1.4.0 too.

**New**
- **An AI can continue a draft that was never published.** Until now an AI could open a report only after its first publication, so a draft from
  **Make report draft** had to be published before an AI could improve it. Now the draft has **Continue with AI**, and it is in the list of **Build with
  AI → Change a report**. The AI gets what each chart shows, the notes people wrote on the charts in Dashboard Builder, and the same page in a form it
  can change. Only the sender and the admins can do this, and the draft stays unpublished. An AI cannot remove the row-level security of
  such a draft. `git pull` works with it too. See `build-reports.md`, *Start from charts you made yourself*.
- **Six more types of connection.** ClickHouse, Amazon Redshift, Oracle Database, Trino / Starburst, Amazon Athena, and **files on Amazon S3 or Google
  Cloud Storage** (CSV, Parquet, JSON: each folder is a table). All of them work in reports, models and Explore, read-only as before. Setup for
  each: `connect-your-data.md`. The image grows by about 100 MB (DuckDB, which reads the files). New optional settings: `DIXI_FILES_MAX_MB`,
  `DIXI_FILES_MAX_FILES`, `DIXI_FILES_KEEP_MB`, `DIXI_FILES_MEMORY_MB`, `DIXI_FILES_DIR`.
  ClickHouse, Oracle and Trino are tested against real servers. Redshift and Athena have not been tried on a real account yet: check the
  first numbers, and please report what you find.
- **More reports on one screen.** The Library has one bar on every tab: tabs on the left, **Filter** and **+ Add** on the right. **Filter** holds the topic, the grouping
  and the order. The name of a report is a link that opens it. The code of a report, such as A007, is shown only to people who can edit it; everybody can search for it.
- **The age of old data is a date.** An uploaded file shows its day, e.g. **Data of 12 Dec**; one without a regular pace is never marked as late. Data that ends more than
  two months ago shows its month, e.g. **Data to Sep 2023**, instead of a number of days.
- **A short interruption is no longer an error.** While Dixi restarts, the page asks again by itself and says so only when it takes longer. When the session has
  ended, it says that too, with **Reload page**.

**Fixed**
- **Many people at the same time no longer use up the memory.** Queries, filtered reports and refreshes now share one limit, taken from the memory
  of the server; before, each had its own, and 40 people in Explore could ask for more than a 1 GB installation has. What does not fit waits for its
  turn: people before background work, and whoever has the fewest running first. After 30 seconds the person reads *Dixi is busy*. Admins see and lower
  the limit in **Health → Server resources**. Refreshes no longer plan with 3,200 MB on a smaller server, so on 1 GB large ones may run one after
  another; for more at a time, raise `DIXI_MEM_LIMIT`. See `install.md`, section 2.
- A table browser of SQL Server showed the average of whole numbers without its decimals. It now shows them.

## 1.4.0 — 27 December 2026

**Before you upgrade:** take a backup. Report kinds become types and topics at the first start, and names with accents in the table of data scopes are
rewritten in one form; an older version does not read the new list. There are no new settings. Update the Dixi
plugin for Claude to 1.7.1 if you want it to build apps.
Coming from 1.2.1 or earlier? Read the notes of 1.3.0 too.

**New**
- **Reports and apps, with topics.** Every item is now a **Report** or an **App**, and may have a **Topic**. This replaces the report kinds. An uploaded app,
  such as a calculator, no longer shows a data age, never counts as outdated, and has no **Data** or **Schedule** tab. The upgrade turns the
  kind *Tool* into the type App, and every kind you added or renamed into a topic. *Report*, *Dashboard* and *Analysis* become the type Report,
  so these labels are no longer in the list. The old kinds are kept in the data folder (`kinds.before-types.json`, `tags.before-types.json`).
  Dixi does not guess apps from their names: an admin sets the type with **✎** in the management panel. See `manage-reports.md`.
- **The Library takes the place of the Reports page.** Tabs: **All · Reports · Apps · Drafts**. Reports are rows, and what needs attention comes first: a
  failed refresh, then figures to check, then late data. An app is a card with an icon and a color, chosen with **✎**; click the card to open it. Admins
  add one with **Library → Apps → + Add app**. Links and bookmarks still work: `#reports` opens the tab Reports, and `#tools` opens the tab Apps. The page
  *Tools* is gone; **Dashboard builder** and **Data entry** are in the menu. A start page set to *Tools* now opens Apps.
  The menu section *Reports* is now called **Content**, and *Chart library* is now **Chart gallery**.
- **An AI can build apps.** **Build with AI** has a third choice, **New app**, and a connected AI or git can send one too. In `spec.json` an app says
  `"type": "app"`, may have an `"icon"` and a `"color"`, and may have no queries (`"queries": []`). It is a draft until a person publishes it, and
  **Publish** warns when an app declares no data source. A report still needs 1 to 10 queries. See `add-an-app.md`.
- **An app cannot contact other addresses.** Dixi blocks scripts, fonts, pictures and requests from elsewhere in every item of the type App, also in share
  links. Reports are as before. **After the upgrade, open your apps once.** If one loads something from another address, put it into the file, or let an
  admin allow the address under **✎ → Allowed addresses**. See `add-an-app.md`.
- **New guide: add row-level security to a report in use** (`add-row-security.md`), with a table for your database, a file to practice with, and what
  changes for the people who read the report.

**Fixed**
- **A change that cannot be saved is no longer reported as saved.** With a full disk, Dixi used to say that access, a schedule or a name was
  saved, and it was gone after the next restart. Now the page shows an error, the earlier setting stays in force, and **Health** names the file.
- **A damaged settings file no longer wipes the settings.** Dixi keeps a second copy of each settings file and uses it when the first cannot be
  read. The damaged file is kept. If there is no copy, **Health** says which file to restore; without the access file, only admins can open
  reports. See `install.md`, sections 9 and 11.
- **Names with accents in row-level security.** A value such as “Café” or “Miền Bắc” can be stored in two ways that look the same; Excel files, Macs
  and some databases differ here. A person whose row used one way saw no data of a report that used the other. Both are now the same value in
  reports, Explore, share links and the list of levels. Existing rows are updated at the first start, and reports need no refresh. If your data holds
  both ways, people now see the rows of both. Case, spaces and missing accents still make a different value.

## 1.3.1 — 27 December 2026

Fixes only: no new settings, and nothing to change after the upgrade. Coming from 1.2.1 or earlier? Read the notes of 1.3.0 too.

- **Load samples** also makes a model, so that **Explore** has sales data to open at once. Before, it said that there were no models.
- **People shows when somebody last signed in** also for those who only open the link of a report. They were listed as **Never** before.
- A table with one row per month is no longer called out of date while its newest month is still running.
- The guide for trying Dixi on a laptop removes the images under their real names, and no longer mentions slower emulation on Apple Silicon.

## 1.3.0 — 27 December 2026

**Before you upgrade:** there are no new settings, and your stored data stays as it is. Take a backup anyway: an older version cannot show the
new forecasts, cohorts and parameters. If a script or an AI of yours calls the MCP tool `chart_library`, change it to `search_charts`, and update the
Dixi plugin for Claude to 1.7.0. Coming from 1.1.0 or earlier? Read the notes of 1.2.0 too.

**New**
- **Forecast.** Under **Analytics** in Explore: the next periods of a line or of columns by date, with an 80% or 95% range, their total, and how far off the method was when it
  forecast the last periods from the ones before. If repeating the year before is as good, Dixi does that and says so. It works on dashboards and in reports too. See `find-trends.md`.
- **Trend lines that say how sure they are.** Below the chart: the slope per month (or week, day…), its 95% confidence range, R², p and the number of points; on a
  scatter plot also the correlation. New: constant growth in %, a confidence band and one line per color, in the menu **Trend ▾**. Periods that are not
  over yet no longer count, so a trend can differ from the one shown before the upgrade. See `find-trends.md`, *Trend line*.
- **Median, percentile and standard deviation**, in the menu of a measure and in formulas: `MEDIAN([Order value])`, `PERCENTILE([Delivery minutes], 0.9)`,
  `STDEV([Order value])`. Exact and the same on every type of connection, in dashboards, reports, catalog metrics and through MCP. Metrics of dbt with
  these aggregations can now be imported. MySQL needs version 8.0 or later. See `calculated-fields.md`.
- **Per customer, per day: totals of totals.** What does an average customer spend, what is sold on an average day, how many customers ordered at least 3 times?
  In the menu of a measure (**Per customer, per day…**) or as a formula: `AVG(PER([Customer ID], SUM([Net sales])))`. In Explore, on dashboards, in reports and
  through MCP. See `calculated-fields.md`, *Per customer, per day*.
- **Cohort retention.** Customers grouped by the month of their first order, and how many come back later, as a table or as curves. In Explore, on
  dashboards and in reports. See `choose-a-chart.md`, *Cohort retention*.
- **Parameters: what if.** A slider that every reader can move, e.g. a price change from −20% to 20%. Charts, dashboards and reports follow it. Create one in
  Explore with **⇿ Create parameter** and use its name in a calculated field. See `calculated-fields.md`, *Parameters: what if*.
- **Chart library.** 49 charts in 9 groups, under **Reports → Chart library**, to help you choose: when to use each one, when to choose another, how to
  read it and the data it needs, with an example. All of them have the same colors and sizes, light and dark, and fit laptop, tablet and phone.
  The same charts are in the Dashboard Builder. An AI connected to Dixi finds them with `search_charts`, so you can ask it for one by name. It replaces
  the earlier page with charts of Apache ECharts; its MCP tool `chart_library` is gone.
- **New charts in reports made with AI:** variance bars, before and after, butterfly, radar, small multiples, slope, ranking over time, calendar, treemap,
  sunburst, size and mix, Pareto, breakdown tree, flow (sankey), histogram, box plot, timeline, map with points and table with trends.
- **For analysts:** violin plot and ridgeline (the shape of a spread), 3D scatter and 3D surface that you turn with the mouse, a finger or the arrow keys.
- **One small chart per region, team or month** (`"facet"` in a declared page): works for 24 chart types, all panels on one scale.
- **Average, trend, moving average, target range and events over a chart** (`"layers"`). Dixi calculates the averages and trends.
- **Work with a chart in a report:** click a name in the legend to hide it, double-click to see only that one, drag over dates or points to zoom, and open
  any chart as large as the window. These work offline too, in a report sent as a file. Reports get them at their next refresh. See `read-reports.md`.
- **Four worked examples for people who have never made a report**, with files to download: from raw data, from a database without metrics, from a
  weekly Excel file, and from no data at all. Begin with `where-to-start.md`; it is also linked from **Get started** on the Reports page.

**Changed**
- **A guide behind every page.** The **?** in the top bar opens the guide to the page you are on. The user guide has new parts on workspaces, groups,
  Health and Settings, and every part of it now has its own address.
- **Easier to read.** Gray, green and orange text is darker on a light background, and small buttons are larger to tap.
- **Failed connections say what to do.** The list shows the reason under “Error”, and Health uses the same words instead of a technical message.
- **Channels shows times on the clock of Dixi**, like the schedules beside them. It used the clock of your computer before.
- **Ask in Explore: “vs last year” compares this year so far**, not only this month. “Compared with the year before” is understood too.
- **Sharing says at once when somebody will see no data**, and no longer warns about a group whose people all have rows of their own.
- **Easier to find:** admins delete a report in the **⋯** menu of its row, and Channels says where alerts are set. An alert on the latest month warns
  while that month is not over.

**Fixed**
- **Tablets and phones.** In Explore, a tap on a field opens its menu on a tablet too; before, that needed a double-click or a right-click. On a phone,
  Safari no longer zooms in when you select a field to type in, the **Tables** tab fits the screen, the open tab of a report stays in view, and
  dialogs keep their buttons above the browser bar. The grey shadow along the edges of the page is gone.
- Cleaning steps: **Read dates** is no longer suggested for dates that are read already.
- One heatmap per store or product shows its last row again, and a heatmap with a row of its own is as high as its rows.

## 1.2.1 — 26 December 2026

- **Coming from 1.1.0 or earlier? Read the notes of 1.2.0 too.** They contain a security fix for Snowflake connections, and a change in how reports
  keep earlier periods that needs a decision from you.
- **The role in `list_reports` is in English.** AI assistants and scripts that read reports through the MCP endpoint now get `viewer`, `editor`,
  `owner` or `admin`. Before, they got internal codes. **If a script of yours compares this value, change it.**
- **Examples for people who work with data**, in the repository under `examples/`: a small Python client, a notebook that reads the rows of a report
  into pandas and sends a forecast back as a draft, and a report with three mistakes for the number check to find.

## 1.2.0 — 26 December 2026

- **Security, Snowflake connections only.** Filter values are now quoted correctly; before, row-level security could be bypassed. **Upgrade if you
  use Snowflake.** The filter **contains** now works on Snowflake too.
- **Reports keep only their latest data unless Snapshots is on.** Links to such a report have no `?period=`, and each refresh or upload replaces
  the previous one. To keep a version per day, or per run, turn on **Overview → Snapshots** on the report. Reports whose schedule was
  set to keep every run start with it on. The upgrade deletes no existing period: earlier ones stay in **Overview** until somebody
  deletes them. **After the upgrade, turn it on for every report whose readers need earlier periods.** See `refresh-a-report.md`.
- **Publish shows what a draft changes.** The dialog now starts with the sender's reason, every change by name, and the numbers of the
  published version next to those of the draft. The page of the draft shows the same to its editors. If the summary cannot be loaded, the
  draft cannot be published.
- **Use this version** accepts only versions that were published before. For one that never was, admins get **Open as draft**. Dixi does not know
  whether a version uploaded before this upgrade was published; an admin can confirm it.
- **The owner of a new report is the person who sent it**, no longer the person who published it.
- An AI assistant has to say why a change is wanted when it sends a draft. Update the Dixi plugin for Claude to 1.6.0.
- **Request access.** People who open a report they cannot see, or who see no report yet, can ask for access. The report owner (or an admin) answers
  at the top of the Reports page. With `DIXI_SMTP_*` set, the owner also receives an email, and so does the person once access is given.
- **Data freshness follows the pace of the report.** A monthly report uploaded by hand shows its month, e.g. **Nov 2026**, and counts as outdated only
  when the next month is overdue. Weekly and quarterly reports work the same way.
- **Publish says what happens next.** For a new report the dialog states when it will refresh and lets you change the time or turn the schedule
  off. After publishing: **Open report** and **Share**.
- **Better samples.** **Load samples** now adds a sales report with charts that refreshes and shows each person only their region. Samples loaded
  before the upgrade stay as they are.
- **Help is ordered by task**, and the guides have pictures. New: `read-reports.md` for readers, one page to forward, and
  `build-reports.md` for people who build reports.
- **Every page has its own address.** Reload stays on the open page, and Back and Forward move between pages.
- **An AI did not know that a metric covered only part of the rows.** `query_metrics` now says so when row-level security limits the person.
- **An editor could put an unpublished version in use** with **History → Use this version**, without the checks of Publish.
- **After 20 newer drafts, a refresh used the package of the first publication**: old calculations, no warning. The version in use is now
  never dropped. If its package is missing, the refresh fails with a message, readers keep the last numbers, and **Health** lists the report.
- **Figures that become empty.** A report now shows **Check figures**, from its first refresh, when a column its metrics use has no values. In Data
  entry, removing or renaming a column that a report or model reads asks for confirmation and names them.
- **Build with AI: who sees which rows.** The brief you copy into a chat now explains row-level security to the AI. Before, a request such as
  “each manager sees only their own region” could come back as a report that shows all rows to everyone who can open it. For a report built
  that way, check that **Sharing** has a **Row-level security** card.
- **Links in live reports.** A link to another report or period now opens in the whole page. Before, it opened inside the report frame and could
  ask people to sign in again.
- **Why a refresh failed** is shown to people who can edit the report. Readers, and editors who see only part of the rows, see that it failed; the
  reason could name data outside their rows.
- **Reports compared with certified metrics.** Values are now compared as written: `'NORTH'` is not `'North'`. Tables are compared with their schema and
  database. A report that passed before can now show **uses a different calculation**: check the value or the table it reads, or certify a
  version that says the same. Too long formulas and conditions are refused when you save a metric; before, they were cut.
- **Decimal commas in uploaded files.** `1234,56` was stored as 123456 when a column was a number. Such a value is now refused with its row, or read
  correctly with the cleaning step **Read numbers**. **Check items whose files use decimal commas.**
- **SQL in packages that arrive through AI or git** is refused when it calls a function known to read files of the database server or to reach other
  systems, as in models.
- A SELECT that ends with a comment now works as a model.
- **Sharing a connection no longer tests it.** Changing only the name or **Shared with** saves at once. On a narrow screen, the buttons of
  the dialog no longer run past its edge.
- A report whose first refresh failed now says so, with the time of the next attempt. Escape closes an open list before the panel.

**New**
- **Four more charts in Explore:** the *waterfall* (how parts build a total, or what moved it from last year to this year), the *conversion funnel* (how
  many are left at each step), the *bullet chart* and the *gauge* (values against a target). They are in **Show Me** and work on dashboards and in reports.
  See `choose-a-chart.md`.
- **Chart library.** More than 250 ready-made charts in 28 groups (line, bar, pie, map, treemap, sankey, gauge and more), under **Reports → Chart library**.
  Open one to see it live with its code. **Copy for AI** gives your AI the chart and the way to use it in a report. An AI connected to
  Dixi finds them with `chart_library`. The charts use Apache ECharts, which is included; nothing is loaded from the internet.
- **Cleaning steps for messy Excel files.** An item in **Data entry** can tidy a file before it is checked: skip title rows, drop totals, fill merged
  cells, turn one column per month into rows, read `1.234,56`. An admin sets the steps once on a sample file, with suggestions; people then
  upload the file as they receive it and see what each step did before **Submit**. A file that no longer fits is refused with the step and what
  it expected. See `data-entry.md`.
- **All files of a SharePoint or OneDrive folder.** An Excel 365 connection can read every file whose name fits a pattern, e.g. `sales-*.xlsx`, as one
  table, with the file name and its time in two more columns. If one file has other columns or cannot be read, the refresh stops and names it.
- **Write SQL and go straight to a chart.** **Explore → Models → New from SQL** opens an editor with suggestions of tables and columns. Run the
  statement or a part of it, see the first rows, or the error beside its line, then click **Create model and explore**.
- **Sales and targets in one model.** A model can hold up to three more fact tables, such as targets or stock. Each is totaled on its own and joined on
  the fields you match, so nothing is counted twice, and a store with a target and no sales is shown. Row-level security applies to every
  table. **Explore → Models → Edit → More fact tables**. Existing models do not change.
- **Values in your order and your colors, times as times.** The owner of a model drags the values of a text field into order (S, M, L, XL) and gives
  each a color, once; charts, tables, filter lists and reports made from a dashboard follow. Numbers that hold seconds, minutes or hours can
  be shown as a duration, such as 5:30. Reports made earlier from a dashboard need a new report draft.
- **Four charts for harder questions.** *Control limits* on a line show whether a number moves more than usual. The *funnel plot* compares rates between
  stores of different size without blaming small ones for chance. The *sunburst* shows shares on 2 or 3 levels. The *filled map* colors
  your own areas: an admin uploads a GeoJSON file under **Settings → Maps**; Dixi brings no borders.
- **Import from dbt.** Admins import the descriptions, keys and metrics their team already wrote in dbt: **Catalog → Import from dbt**. Dixi lists what is
  new, changed or removed before anything is stored. Metrics become drafts that a person certifies, definitions written in Dixi are never
  overwritten, and metrics Dixi cannot calculate exactly are listed with the reason. See `metrics-catalog.md`.
- **Reports in git.** Keep the files of your reports in git and send them to Dixi from a command line or from CI (**Account → AI access → Reports in
  git**). A push makes a draft; the change summary, the approval and **Publish** stay as they are. See `git.md`.
- **Reference figures.** Give a metric a few numbers from closed books (**Catalog → Metrics → the metric → Add figure**). Dixi calculates them every
  night at 06:00, and after a change of the model or of the certified version, and reports a difference on **Health** and in its Telegram message.
  Nothing runs until somebody enters a figure. The queries go to your source without a user's row limits; similar ones are combined. See `reference-figures.md`.
- **Editors can send new reports.** Anyone who can edit at least one report can build a new one with Build with AI, a connected AI or **Make report
  draft**, without being an admin. Such a draft holds only SQL that reads and a page, and uses only connections the person may use. An admin
  reviews its SQL and publishes it; the sender becomes the owner. People who are admins only to build reports can become editors again. Uploading
  a package that runs code on the server stays limited to admins (`DIXI_EDITOR_PACKAGES`).
- **Approvals.** Off after the upgrade: **Settings → Approvals**. When on, a draft that can alter numbers needs a second person: the report owner
  or an admin, other than whoever sent it. They approve it or request changes. See `publish-a-report.md`.
- **AI assistant.** People ask questions beside a report and get a short answer with the calculation behind it. Dixi calculates every number from
  the rows the person may see; the AI only selects the calculation and writes the sentences. It uses your own account with Claude, OpenAI or a
  compatible server in your network. It is off until an admin connects a provider under **Settings → AI assistant** and a report owner turns it on
  for a report. Handbook entries are used only when marked **Can be used to answer viewers**. Read `ai-assistant.md` first.
- **Company handbook.** **Catalog → Handbook**: short entries about what the data does not say (names in use, conventions, rows that do not
  count, events, thresholds). People with edit access write drafts; admins and department owners approve them. Every AI connected to Dixi
  receives the approved entries, also in the requests copied into a chat. An empty handbook changes nothing. See `handbook.md`.
- **Saved analyses.** In Explore, **Save** (Ctrl+S) keeps your views under a name. The new **Analyses** tab lists yours and those shared with you.
  Share with people or groups to view or edit; the last 20 versions can be restored; two people never overwrite each other. Views
  already in your browser are offered for saving once. See `explore-data.md`.
- **Calculated fields for each row.** In Explore, **Create calculated field** now accepts conditions, text and date functions: `IF [Net sales] >= 500
  THEN "Large" ELSE "Small" END` becomes a field to group, color and filter by, and `SUM(IF [Channel] = "Online" THEN [Net sales] ELSE 0 END)` a
  measure. The editor shows the first values while you write. The fields work on dashboards, in reports made from them and for AI
  assistants, and can be added to the model. Existing formulas are unchanged. See `calculated-fields.md`.
- **Compare with another period.** In Explore, right-click a measure → **Compare with**: the same period last year or the previous period, as a
  value, a difference or a %. An unfinished month is compared with the same number of days. **Over time** adds year, quarter and month
  to date and moving averages. **Explain** can compare a point with the same period last year. See `calculated-fields.md`.
- **Groups, ranges and histograms in Explore.** Right-click a text field → **Create group…**, or a number → **Create ranges…**. **Histogram** in Show
  Me counts the rows in each range. Dates can be grouped by week (from Monday), weekday, month of year and hour. See `calculated-fields.md`.
- **Select several marks.** In Explore, drag a frame around marks on the chart, or Ctrl-click them, then keep, exclude, group or **compare** them
  with the rest or with a second selection. See `explore-data.md`.
- **Worth a look.** An empty view in Explore now lists the few points of the model that fall outside their usual range, ready to open and
  explain. It sends up to 5 queries per model every 4 hours, and is on for existing models. To turn it off: Models → the model → Restrictions.
  See `find-trends.md`.
- **More charts in Explore:** treemap, box plot, map (points from latitude and longitude, without a background map) and dual axis. They also work in
  dashboards and in reports made from them. See `choose-a-chart.md`.
- **Download a chart as a PNG image**, from Explore, from a dashboard in View mode and from reports made from a dashboard. Reports published
  before this version get the button when a new report draft is made and published.
- **Explore: calculations corrected.** Charts and dashboards that use them may show different numbers after the upgrade:
  - *Difference* and *Percent difference* on a date axis compare with the period just before on the calendar. When that period
    has no data the value is empty; it was compared with the previous point on the chart.
  - *Running total* of a ratio, an average or a formula is calculated again on everything so far. The percentages were added
    together. It is not available for distinct counts.
  - In a text table with fields only on Rows, calculations run down the rows (*Rank* was #1 on every row).
  - In a text table, a field on Label, Color, Size or Tooltip gets its own column. Each cell showed only one of its values.
  - *This month*, *Last 7 days* and the other relative dates follow the time zone of the installation instead of UTC.
  - Selecting *(empty)* in a filter list keeps the rows without a value. It returned no rows.
  - A view with more than 8 fields or 40 measures is refused instead of losing the rest.
  Published reports keep their numbers until **Make report draft** is used again.
- **Filters on a removed field.** A view or dashboard block that filters on a field no longer in the model now says so. Before, the filter was
  ignored and the numbers covered more rows.
- **Explore in Vietnamese.** The four tabs of Explore, their menus, dialogs and formula messages are translated. Names and values of your own
  data stay as they are, in every language; before, a field named “Region” or “Status” could be translated too.
- In Explore, a chart with a legend on two lines no longer runs past the bottom of its area.
- **Several runs per day.** Saving a schedule after adding a second run time had no effect and showed no message.
- **Failed drafts.** A draft whose last run failed can no longer be published. The list shows **View error** in place of Publish.
- **Clearer for editors.** Build with AI, drafts and packages now state what an admin has to do. **Share links** appears only for
  people who own a report. Reports uploaded by hand no longer show a refresh schedule.
- A report whose first refresh failed now says so, with the time of the next attempt. Escape closes an open list before the panel.
- **Quick restarts.** Dixi stops within a second when Docker asks (a refresh that is running gets up to 8 seconds to finish). Before, every
  upgrade or restart waited 10 seconds.
- **One set of charts for reports made with AI.** The assistant no longer writes the page. It says which chart shows which metric, and
  Dixi draws it: 17 chart types with the same colors, number format, filters, tooltips and comparisons in every report, on laptop, tablet
  and phone, light and dark. The same request gives the same page. An unfinished month is never compared with a whole one. A
  declaration that names an unknown metric or column, or that adds up a ratio, is refused with the reason. Existing reports with
  their own page work as before; ask your assistant to move one to the new charts. Install the updated Claude plugin to use it there.
- **Move from another tool.** **Reports → Add report → Move from another tool**: add the numbers exported from the old report (Power BI, Tableau,
  Looker, Excel), build the new one with AI, and Dixi compares them one by one. Publish waits until every difference is corrected, or
  accepted by the report owner with a reason. An Excel record of the comparison is kept. See `move-a-report.md`. Other reports publish as before.
- **Alerts on a number.** Report → **Schedule → Alerts** (admins): a message in Telegram, Slack or Teams when a number falls below or rises above a
  limit, or changes by a percentage from the previous day. The number is a metric of the report or any column, for all rows or,
  for example, one region. Checked after every refresh, one message when the limit is crossed and one when the number is back.
  An alert that can no longer be calculated or sent is shown on **Health**.
- **Slack and Microsoft Teams.** **Channels → Slack and Teams**: add a webhook per channel, then use it for alerts and for scheduled
  report links. Mattermost and Rocket.Chat work with `DIXI_WEBHOOK_HOSTS`. See `slack-teams.md`.
- **Faster with many reports and people.** The reports list, People, Health and opening a report no longer slow down as the number of
  reports, people and recorded views grows.
- **Fixed:** after a restart, Dixi no longer forgets the datasets, row counts and columns shown in the **Data** tab of a report until its next refresh.
- First open-source release of Dixi under the GNU AGPL-3.0. No license key, no trial period and no plan limits:
  every feature, including single sign-on through oauth2-proxy, works without one.
- Settings → About shows the running version; `/_dixi/version` returns it as JSON.
- `DIXI_POWERED_BY=off` hides the «Powered by Dixi» badge on report pages, share links and report e-mails.
