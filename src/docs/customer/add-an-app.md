# Add an app

Publish something people *use*, such as a calculator, a checklist or a game for a training day, next to your reports.

**For** everyone who may build reports (with an AI), and for admins (with a finished page). **You need** to know what people should be able to do with
the app, or its `.html` file.

![The tab Apps of the Library: each app is a card with an icon, a name and a topic](img/library-apps.png)

## Let an AI write it

1. Open **Library → ＋ Add → Build with AI** and choose **New app**.
2. Enter a name and say what people should do with it.
3. Paste the brief into your AI chat, and its answer into Dixi. An AI that is connected to Dixi needs only the request.
4. The app is a draft, like a new report. Try it. An admin then publishes it.

To change it later, use **Library → ＋ Add → Build with AI → Change a report**. Every version is kept in **History**.

## Upload a finished page

For admins, when you already have the `.html` file.

1. Open **Library** and click **+ Add → App**.
2. Enter a code and a name, and select the file. There is no data period to enter.
3. Only you and the other admins see it now. **⋯ → Manage → Sharing** gives access to others, as for a report.

To replace the file later: **⋯ → Upload new version**.

## What an app may be

Choose the first line that fits:

| The app needs | How to add it |
|---|---|
| Nothing from outside: a calculator, a checklist, a game | One `.html` file with its scripts, styles and pictures inside. An app written with React or Vue works when it is built into one file |
| Your data, refreshed and with row-level security | A package: `spec.json`, the SQL and one page. At most 30 files, 5 MB per file and 25 MB in total. Ask a connected AI to build it |
| Its own sign-in, its own server, or several people changing the same records | Run it somewhere else. In Dixi, add a small app with a button that opens it |

**An app does not save what people enter.** After a reload it starts again. To keep entries, let the app open a form of **Data entry**. Dixi stores the
answers in a table, and an app or a report can read that table with a query.

**An app cannot contact other addresses.** Dixi blocks scripts, fonts, pictures and requests from elsewhere, so what people type into an app is not sent
away unnoticed. If a page needs another address, Dixi says so after the upload and in **Publish**. The best answer is to put everything into the file.
When that is not possible, an admin enters the address under **⋯ → Manage → ✎ → Allowed addresses**, for example `https://api.example.com`.
Allow only addresses you trust: the app can send there what people type. A link or a button in the app can still open another page.
For reports, see [publish-a-report.md](publish-a-report.md#pages-that-use-other-addresses).

**Before you share an app**, check that:

- no real figures are typed into the page: use a query, or a box people fill in;
- no password, key or token is in the file: everyone who opens the app can read it;
- it works on a phone and with the keyboard;
- one person is its **Owner** in **Sharing** and answers questions about it.

**Figures in an app.** When an app declares no data source, **Publish** says so: Dixi does not refresh or check a figure that is written in the page. If
an app needs real figures, ask a connected AI to build it with a query. It then has a schedule and shows how old its data is, like a report.

An app sent as a package can bring its type, icon and color. What an admin or editor chose with **✎** stays, unless a new version changes that setting.

## Check before you share it

- no real figures are typed into the page: use a query, or a box people fill in;
- no password, key or token is in the file: everyone who opens the app can read it;
- it works on a phone and with the keyboard;
- one person is its **Owner** in **Sharing** and answers questions about it.

## Common problems

| Problem | What to do |
|---|---|
| A picture, a font or a script is missing | It is loaded from another address. Put it into the file, or let an admin allow the address. |
| What people entered is gone | An app does not save entries. Let it open a form of [Data entry](data-entry.md). |
| The figures in the app are old | They are written in the page. Ask a connected AI to build the app with a query. |
| The app has no schedule | It declares no data source, so there is nothing to refresh. |

## Next

- Give people access: [share-a-report.md](share-a-report.md)
- Change its icon, color or topic: [manage-reports.md](manage-reports.md#set-the-type-and-the-topic)
