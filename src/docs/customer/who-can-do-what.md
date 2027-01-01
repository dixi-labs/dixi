# Understand roles and permissions

See what a viewer, an editor, an owner and an admin may do, before you give somebody a role.

**For** admins and report owners. The page also says what Dixi protects, and what stays the job of the person who runs the server.

## Roles on a report

| | Viewer | Editor | Report owner | Admin |
|---|---|---|---|---|
| Open, filter and print the report, within their rows | Yes | Yes | Yes | Yes |
| See the waiting draft of a changed report, within their rows ¹ | Yes | Yes | Yes | Yes |
| Refresh, schedule, add a new period | | Yes | Yes | Yes |
| Send a changed report as a draft: page, texts, dates | | Yes | Yes | Yes |
| Change its SQL or read other data | | With the right to use the connection | With the right to use the connection | Yes |
| Share the report, rename it, replace a past period | | | Yes | Yes |
| Publish a draft | | | | Yes |

A person gets a role by name, through a group, or through **General access** for everyone at the organization. A role can end on a date.

¹ Not people without an account. When the sender sees only some rows of the report, the draft is open only to people who see all of them: the draft decides which
rows belong to whom, and nobody has checked it yet.

The draft of a **new** report is seen only by its sender and the admins, until it is published.

Row-level security works beside the role: it limits the **rows**, also for editors. See [data-scopes.md](data-scopes.md).

![The Sharing tab: the owner, two groups as viewers and one as editor](img/panel-sharing.png)

## Only admins

- People, groups and other admins.
- Connections and their passwords, channels, sign-in settings.
- Publishing, approvals, backups and the trash.
- Uploading a report package with code of its own (`.mjs` files). Such code **runs on your server**, so read it first. `DIXI_EDITOR_PACKAGES=1`
  lets editors upload and publish such packages; leave it off unless every editor may run programs there.

Give the admin role to at least two people and to no more than you need.

## People without an account

| Way in | What it opens |
|---|---|
| Share link | One report, until the link expires or is revoked. Whoever has the link can read it |
| Public form | Adding a row to one table |

## AI assistants

An AI that is connected to Dixi acts as the person who connected it: same reports, same rows. It cannot publish, change access, see passwords or
delete. Its reports arrive as drafts.

## What Dixi protects, and what you protect

| Dixi | You |
|---|---|
| Checks the role on every request | Who is an admin, editor or owner |
| Removes rows before a page leaves the server | The table that says who sees which rows |
| Encrypts saved passwords with `DIXI_SECRET_KEY` | That key and the `.env` file |
| Keeps a report from acting as its reader | Whom you let upload packages with code |
| Stops drafts, apps and reports sent by an AI from contacting other addresses | The addresses you allow, and the pages people upload |
| Sends only reading queries to your sources | A **read-only** account for each connection |

The steps for a new server are in the security checklist of [install.md](install.md#10-security-checklist).

Found a hole in the left column? Write to **security@usedixi.com** instead of opening a public issue.

## Common problems

| What you see | Why, and what to do |
|---|---|
| “No access” on a link from a colleague | The link opens the report only for people with access. Click **Request access**, and the owner decides |
| You can open a report but not share it | You are a viewer or an editor. The report owner and the admins share |
| Your draft does not go live | An admin publishes. If approvals are on, a second person has to agree first |
| A colleague sees other numbers than you | You may see different rows. The small label “Your data: …” in the report says which |

## Next

- Give access to a report or a workspace: [share-a-report.md](share-a-report.md)
- Limit the rows: [data-scopes.md](data-scopes.md)
- Ask for a second person before something is published: [publish-a-report.md](publish-a-report.md#ask-for-a-second-person-approvals)
