# Schedule refreshes, emails and alerts

Let Dixi refresh a report on fixed days, send it to people, and write to you when a number crosses a limit.

**For** editors and owners of a report; alerts and channels are for admins. **You need** a report that reads a [connection](connect-your-data.md) or a table from
[Data entry](data-entry.md). A report uploaded as a file has no schedule.

## Refresh on a schedule

1. Choose **⋯ → Manage** on the report and open the tab **Schedule**.
2. Select **Daily**, **Weekly**, **Monthly** or **Specific dates**, and the time. **+ Add a time** adds more runs for the same day.
3. Click **Save schedule**.

![The Schedule tab: every day at 07:00, with weekly, monthly and fixed dates as further choices](img/schedule.png)

- Choose a time after the nightly load of your source. Times follow the time zone of the installation (`DIXI_TZ`).
- **Several runs a day** on a report with [Snapshots](refresh-a-report.md#keep-earlier-versions-snapshots): choose whether every run is kept as a separate
  version, or the last run replaces the earlier ones.
- **Today** shows which runs are complete, being retried or missed. A run that failed is tried again after 5, 15 and 45 minutes.
- **Pause all** stops the schedule without deleting it. The page **Schedules** shows all reports together.

## Email

1. In the tab **Schedule**, under **Email this report**, click **+ Schedule email**.
2. Enter email addresses or group names.
3. Choose **after each refresh** or fixed days, and what to send: the link only, the data as Excel, or the report file.
4. Click **Save**, then **Test** to send one to yourself.

Only people who have access to the report receive it. A report with row-level security is always sent as a link. An admin sets up the mail server once: see
[settings.md](settings.md#email).

## Send to Telegram, Slack or Teams

For admins. **Schedules → Channels** holds the ways out.

**Telegram**

1. In Telegram, create a bot with **@BotFather** and copy its token.
2. In Dixi, open **Schedules → Channels → + Add bot**, enter the token and click **Save & check**.
3. Add the bot to your group. For a channel, make it an administrator.
4. Send `/start@bot_name` in the group. Then click **+ Add schedule** in Dixi, select the report and the bot, click **Find chat ID** and select the chat.
5. Choose the time and what to send: the report file, which opens without signing in, or a link only. Click **Send test**, then **Save**.

**Slack and Microsoft Teams** need a webhook per channel: see [slack-teams.md](slack-teams.md). They receive a link, and people sign in to open it.

**Send now** on a schedule sends it once. **Recent deliveries** shows what was sent and what failed.

## Alerts

At the bottom of the **Schedule** tab, admins add a message (Telegram, Slack or Teams) for when a number crosses a limit: select the
number, the rows it counts (for example the latest day, region North), the condition and the channel. The current value is shown
next to the limit. **Send test** shows the message in the channel before you save. Alerts are checked after every refresh, not
between refreshes, and not when the source delivered only part of the data.

![A new alert: revenue of the latest month below 600,000, sent to a Slack channel; the current value is next to the limit](img/alert.png)

An alert sends one message when the limit is crossed and one when the number is back.

## Check that it works

1. Click **Send test** or **Test** and look at the message on a phone.
2. The next morning, look at **Today** in the tab **Schedule**, or at **Schedules** in the menu.
3. Admins see every failed refresh and delivery on [Health](maintain-dixi.md#read-the-health-page).

## Common problems

| Problem | What to do |
|---|---|
| *Email is not set up on this server* | An admin adds the `DIXI_SMTP_*` lines to `.env`. |
| Somebody does not receive the email | They have no access to the report: the list says how many were skipped. |
| **Find chat ID** shows no chat | Send `/start@bot_name` in the group again, then click it once more. |
| The report runs at the wrong hour | The time zone of the installation is wrong: set `DIXI_TZ`. |
| An alert came late | Alerts are checked after a refresh, not in between. Add another time to the schedule. |

## Next

- Refresh by hand or for a past day: [refresh-a-report.md](refresh-a-report.md)
- Look for unusual values yourself: [find-trends.md](find-trends.md)
