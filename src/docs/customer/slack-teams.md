# Connect Slack or Microsoft Teams

Send alerts and report links to a channel.

**For** admins. Dixi posts **alerts** (a number crossed a limit) and **scheduled report links** to a Slack or Teams
channel through a webhook: an address that belongs to one channel. Each channel needs its own.

Slack and Teams receive text and a link, not the report file. People who click the link sign in to Dixi and see what they are
permitted to see. Set `DIXI_PUBLIC_URL` in `.env`, otherwise there is no link to send.

The server must be able to reach `hooks.slack.com` (Slack) or the Microsoft address in your webhook (Teams) on port 443.

## Slack: create the webhook

1. Open <https://api.slack.com/apps?new_app=1>, create an app (for example “Dixi”) and select your workspace.
2. Open **Incoming Webhooks** and switch on **Activate Incoming Webhooks**.
3. Click **Add New Webhook to Workspace**, select the channel, then **Authorize**. For a private channel, you must be a member.
4. Copy the URL. It starts with `https://hooks.slack.com/services/`.

For another channel, repeat steps 3 and 4 in the same app. Your workspace may require an administrator to approve the app.

## Microsoft Teams: create the webhook

1. In Teams, open the channel, then **⋯ → Workflows**.
2. Select the template **Send webhook alerts to a channel**, check the team and the channel, then **Save**.
3. Copy the webhook URL.

Notes:

- The older **Incoming Webhook** connector was switched off by Microsoft in May 2026. Its addresses (`….webhook.office.com`) no
  longer work and Dixi refuses them.
- If you build the workflow yourself, use the trigger **When a Teams webhook request is received** and allow **Anyone**: Dixi
  does not sign in to Microsoft. Anyone who has the URL can then post, so treat it as a password.
- The workflow belongs to the person who created it. Add a second owner, so that it continues when that person leaves.
- Teams confirms that it received the message, not that it appeared in the channel. If a test shows as sent but nothing appears,
  open the run history of the workflow.

## Add it to Dixi

**Schedules → Channels → Slack and Teams → + Add channel**: select the service, enter a name such as `#sales-daily`, paste the URL, click
**Send test**, then **Save**. The URL is stored encrypted and is not displayed again. To replace it, edit the channel and paste
a new one.

![Add channel: the service, a name and the webhook URL](img/channel.png)

Then use it:

- **Alerts:** report → **Schedule → Alerts → + Add alert**, and select the channel under **To**.
- **Scheduled link:** **Schedules → Channels → + Add schedule**, and select the channel under **Send to**.

![An alert that writes to the channel Leadership when revenue of the latest month falls below 600,000](img/alert.png)

An alert uses the total of all rows, also in a report that limits rows per person. Consider who is in the channel.

## Mattermost, Rocket.Chat

Chat servers that accept Slack's webhook format can be used too. Add their host to `.env`, for example
`DIXI_WEBHOOK_HOSTS=chat.example.com`, restart Dixi, and add the channel with the service **Slack**.

## Common problems

| Message in Dixi | What to do |
|---|---|
| the webhook was removed or is wrong | Create a new webhook and paste its URL |
| the channel is archived | Use another channel |
| the webhook does not accept messages from outside | In the Teams workflow, set the trigger to **Anyone** |
| cannot be reached from this server | Allow the address in the firewall |

A failed alert is tried again twice within 20 seconds and again after the next refresh, and is shown on **Health**.

## Next

- Alerts, schedules and Telegram: [schedule-a-report.md](schedule-a-report.md)
- Health messages for admins: [maintain-dixi.md](maintain-dixi.md)
