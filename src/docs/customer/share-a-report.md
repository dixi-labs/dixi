# Share a report

Give people, groups or a partner without an account access to a report, and decide how long it lasts.

**For** report owners and admins. Editors and viewers cannot share. **You need** to know whether everyone may see all rows. If not, set up
[row-level security](#limit-the-rows-first-if-needed) first.

## Share with people and groups

1. In the Library, choose **⋯ → Manage** on the row of the report and open the tab **Sharing**.
2. Leave **General access** on *Only people added*, or choose *Everyone at* your organization.
3. **Add a person or group** and select a role:

   | Role | May |
   |---|---|
   | **Viewer** | Open, filter, print and download the report |
   | **Editor** | Also refresh, set the schedule, upload new periods and send drafts |
   | **Report owner** | Also share and rename the report |

4. For a consultant or an audit, set **Access until**: access ends by itself on that day.
5. Click **Copy report link** and send it. The link opens only for people with access.

![The Sharing tab: Ana sees the North, Ben sees the South](img/first-report-sharing.png)

Share with groups rather than with single people: a new colleague then only joins the group. **Recent access changes** lists each change and its author.

### Answer a request

People who cannot open a report can ask for access. Their requests stand at the top of the **Library**: **Allow viewing** or **Decline**. With row-level
security, add a rule for the person as well; without one they see no data.

## Limit the rows first, if needed

A report with row-level security shows each person only their own rows. In **Sharing → Row-level security**, select a person and the part of the data they
may see, then click **＋ Add**. A person with access and without a rule sees no numbers.

- The box is missing? The report shows all rows to everybody. See [add-row-security.md](add-row-security.md).
- The same rules for many reports: [data-scopes.md](data-scopes.md).

## Send a share link to somebody without an account

A **share link** opens one report without signing in. Whoever has the link can read it, so send it only to the people it is meant for.

1. Open the tab **Sharing** of the report and click **＋ New link** under **Share links**. The same button is under **Access → Reports**.
2. Select the report. **Period** is *Latest*, which follows new data, or one pinned period.
3. Select when the link **ends**: after 1, 7, 30 or 90 days. No link lasts forever.
4. A report with row-level security asks for the **Rows the link shows**, e.g. `North`.
5. Add a note such as *Board pack, March*, and click **Create link**. Copy it and send it.

**Revoke** ends a link at once, and this cannot be undone. A link also stops when the person who made it loses access to the report. **Health → Usage** counts the views
through share links, with the note of the link. A report can have 50 active links. An admin can turn the feature off (`DIXI_SHARE=0`) or allow longer links
(`DIXI_SHARE_MAX_DAYS`): see [settings.md](settings.md#share-links).

## Groups

Whoever joins a group gets its reports. Admins open **Access → People & groups**, select **Groups** and click **＋ New group**. Enter a
name, then choose who belongs to it:

- **Email list:** the addresses you type.
- **By email domain:** everyone whose address ends in your domain, also people who join later.

Click a group to see its members and the reports it opens. The group code cannot be changed later.

## Workspaces

A workspace puts several reports behind one link, with a menu. Reports can be in more than one.

![A workspace: four reports in two groups in the menu, one of them open](img/workspace.png)

1. **Workspaces → ＋ New workspace** (admins). Enter a name.
2. **＋ Add group** makes a heading in the menu, such as *Sales*. **＋ Add report** puts reports under it. Drag a row, or press ↑ and ↓, to reorder.
   **Menu preview** shows what people will see.
3. **Save**, then **Copy link** and send it.

A workspace gives nobody access. People see only the reports that were shared with them.

## Check who sees what

1. In **Sharing**, click the eye next to a name, then **Open as this person**.
2. An admin sees all reports of one person under **Access → People & groups**: click the person.
3. For a share link, open it in a private window of your browser, where you are not signed in.

## Common problems

| Problem | What to do |
|---|---|
| “No access” for a colleague | They are not in the list or in a group of it, or their access has ended. Check the spelling of the email address. |
| A person opens the report and sees no numbers | They have no rule in row-level security, or its value is spelled differently from the data. |
| **＋ New link** is missing | You do not own the report, or an admin has turned share links off. |
| A share link says that it is no longer valid | It has expired or was revoked. Create a new one. |

## Next

- Send the report by email or to a channel: [schedule-a-report.md](schedule-a-report.md)
- What each role may do: [who-can-do-what.md](who-can-do-what.md)
