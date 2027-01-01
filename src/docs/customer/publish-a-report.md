# Publish a report

Check what a draft changes, then put it in front of your readers.

**For** admins, who publish, and for editors, who send drafts. **You need** a draft: from [Build with AI](build-reports.md), a connected AI, git, or
**Make report draft** in the Dashboard Builder. Readers see nothing of a new report until somebody publishes it.

## Steps

1. Open **Library → Drafts** and open the draft. Try its filters and compare one number with a figure you trust.
2. Click **Publish**. The dialog shows why the draft was sent, what it changes, and the old and new numbers.
3. For a new report, the dialog says when it will refresh. Change the time or turn the schedule off there.
4. Confirm. Then click **Open report** or [**Share**](share-a-report.md). A new report is open to nobody except its owner and the admins.

![The Publish dialog: why, what changed, and the published numbers next to those of the draft](img/publish-changes.png)

## Read the Publish dialog

The dialog and the page of the draft show, in this order:

- **Why:** the words of the sender, who may be an AI assistant.
- **What changed.** *Check carefully* lists what can alter numbers: formulas, SQL, filters, connections, dates, row-level security, number format,
  page code. *Appearance only* lists titles, texts, order, size and chart types.
- **Numbers:** every metric in the published version and in the draft, for the latest complete period and the period that differs most, with the item that
  moved most. Only dates that both versions have are compared. *Different, but not touched by this change* means the source had other data when the
  draft was read; both times are shown. The figures come from the data in the two report files, so a page with code of its own may
  show others. Report files over 80 MB are not compared, and the dialog says so.

- **Other addresses:** a page that loads or sends something outside Dixi is named here, with the addresses. See below.

People whose rows are limited by row-level security see the changes, not the numbers.

## Pages that use other addresses

A page can load a font or a picture from a website. In the same way it could send the data of the report there. Dixi therefore blocks other addresses:

| Page | Other addresses |
|---|---|
| Every draft | Blocked |
| A report sent by a connected AI, pasted from an AI chat, or sent with the `dixi` command | Blocked, also after publishing and in share links |
| An app | Blocked, see [add-an-app.md](add-an-app.md) |
| A report a person uploaded in Dixi, or one published before this rule | Not blocked after publishing. The Publish dialog and **✎** name the addresses |

- **Best:** ask the sender to put scripts, styles, fonts and pictures into the page.
- **When a report needs an address:** an admin enters it under **⋯ → Manage → ✎ → Allowed addresses**, for example `https://fonts.example.com`. It counts
  for the report, its drafts and its share links. Allow only addresses you trust: the data of the report can be sent there.
- **Print** a blocked page with Ctrl+P or with **Print** in Dixi. The print command in the menu of the browser prints only the part you see.
- **What Dixi cannot block:** a link that somebody clicks and that opens another page with data in its address. You see that page open. Browsers also do not let
  Dixi block WebRTC, the technique of video calls, or connections made in advance (`preconnect`, `speculationrules`). Dixi therefore refuses a page that has one of them when
  an AI, an AI chat or the `dixi` command sends it. An upload by a person is not checked this way. Look at the page code of a draft whose sender you do
  not know.
- An address that a script puts together piece by piece is blocked, but not named.
- A report file that was downloaded, or sent by email or to a channel, opens outside Dixi, and nothing is blocked there.

## Who may send a new report

Anyone who can edit at least one report can build a new one with **Library → ＋ Add → Build with AI**, a connected AI, git or **Make report draft**.

- **What it may contain:** SQL that only reads, and a page. Code that runs on the server is refused. It reads only connections the person may use.
- **Who sees the draft:** the sender and the admins, under **Library → Drafts**. The sender can send a corrected version with the same code, let an AI
  continue the draft (**Continue with AI**), refresh it or discard it. A code that is used by another draft, or was used by another report before, is refused.
- **Admins** see who sent it, the reason, the connections and the SQL of each query, then publish or discard it. With `DIXI_SMTP_*` set, the
  admins receive an email when the draft is ready, and the sender when it is published.
- **After publishing** the sender is the report owner and shares it.

## Ask for a second person: approvals

For admins, under **Settings → Approvals**, off by default. When on, a draft that can alter numbers needs a second person: the report owner or an
admin, other than whoever sent it. An owner who cannot publish has **Approve** on the page of the draft; an admin gets **Approve and publish**.
**Request changes** blocks the draft until a new version is sent; the sender and their AI assistant can read the reason. An approval ends when a new draft
arrives or another version is published. New reports, appearance changes and going back to a published version need one person. **History** shows who sent,
approved and published each version, and **View changes** the numbers they saw. Settings names the reports for which nobody else could approve. The setting
prevents mistakes; it does not stop an admin who turns it off.

## Check after publishing

1. Open the report from the **Library** and look at the date line at the top.
2. In **Sharing**, click the eye next to a name, then **Open as this person**: see what a reader sees.
3. Was it wrong? **History → Use this version** goes back to a version that was published before.

## Common problems

| Problem | What to do |
|---|---|
| **Publish** is missing | Only admins publish. Tell an admin that the draft is ready. |
| The list shows **View error** instead | The last run of the draft failed. Open the error, correct the draft and send it again. |
| The numbers differ, but nothing in the draft touches them | The source had other data when the draft was read. The dialog shows both times. |
| *uses WebRTC … is not accepted*, or the same with `preconnect` or `speculationrules` | Ask the AI to remove it and to send the package again. The page works without it. |
| A font, a picture or a chart is missing | It comes from another address. See [Pages that use other addresses](#pages-that-use-other-addresses). |
| *This summary could not be loaded* | A draft cannot be published without the summary. Reload the page. |

## Next

- Give people access: [share-a-report.md](share-a-report.md)
- Set the refresh times: [schedule-a-report.md](schedule-a-report.md)
