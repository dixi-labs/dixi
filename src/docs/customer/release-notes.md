# Release notes

Read this before every upgrade: what changed, and whether a backup is required first.

## Unreleased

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
