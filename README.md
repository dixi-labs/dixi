<p align="center">
  <img src="docs/assets/logo.png" alt="Dixi" width="88">
</p>

<h1 align="center">Dixi</h1>

<h3 align="center">Publish AI-generated HTML reports — one link, live data, the right rows for every reader.</h3>

<p align="center">
  Claude or ChatGPT builds the report. Dixi makes it shareable: governed numbers, row-level access, auto-refresh, self-hosted.
</p>

<p align="center">
  <a href="#quick-start"><b>Get started in 4 commands ↓</b></a> &nbsp;·&nbsp;
  <a href="https://usedixi.com"><b>Live demo →</b></a> &nbsp;·&nbsp;
  <a href="https://usedixi.com/docs/"><b>Docs →</b></a> &nbsp;·&nbsp;
  <a href="docs/mcp.md"><b>Connect your AI →</b></a> &nbsp;·&nbsp;
  <a href="https://github.com/dixi-labs/dixi/discussions"><b>Discussions →</b></a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-4B3FDD"></a>
  <a href="docs/mcp.md"><img alt="MCP server" src="https://img.shields.io/badge/MCP-server-FF6B3D"></a>
  <a href="docs/install.md"><img alt="Self-hosted with Docker" src="https://img.shields.io/badge/self--hosted-docker%20compose-2496ED"></a>
  <a href="https://github.com/dixi-labs/dixi/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/dixi-labs/dixi?style=flat&color=4B3FDD"></a>
</p>

<p align="center">
  <img src="docs/assets/social-preview.png" alt="AI builds the HTML report. Dixi delivers the right numbers to the right people." width="860">
</p>

---

## Our vision: BI after drag-and-drop

We believe the next generation of BI is **written by AI and published as HTML**. You describe the report, AI writes the queries and
the page, a person approves it. Nobody drags charts onto a canvas, and nobody is held back by the visuals a tool happens to ship.

What does not change is why companies have BI at all: numbers that people can rely on. That part still needs a data model, one
definition per metric, access rules, refresh and history. **AI is the author. Dixi is the publisher.**

| Part of BI | Before | With Dixi |
|---|---|---|
| Building the report | Drag and drop, one visual at a time | AI writes it as HTML, from your definitions |
| Data model | Inside the BI file | Read from the SQL and checked: tables, joins, keys |
| Metric catalog | Often a wiki page | Certified definitions; a report that differs needs a written reason |
| Access | Usually per workspace or role | Per person and per row, cut on the server |
| Refresh and history | Usually the latest numbers | Each refresh is a period you can open again |
| Publishing | Often a licence per reader | One link, no fee per reader |

Our goal is to make Dixi **the fastest way from a question to a published report that people can trust**.

## Why Dixi exists

More and more people ask AI to build their reports as HTML — and the reports are good.

**Why HTML?** Because it can be anything: a dashboard, a one-page brief, a mobile scorecard, a custom chart no BI tool ships.
Design stops being the bottleneck — you describe what you need, and AI does the building and the polishing.

**Why not just use an enterprise BI platform?** It works, but the cost often grows with every reader (per-user
licences, or a large capacity before readers are free), heavy reports can be slow at peak hours, and every new layout
has to fit inside the visuals the tool ships. A static HTML report served from your own
server loads instantly, costs nothing per extra reader, and can look exactly the way the business needs.

But a report in a chat window is not yet a report a team can rely on. The same questions come back every week:

- **How do we share it without exposing raw data?** An HTML file carries its whole dataset; anyone can open the source.
- **How does it stay up to date?** A file is a snapshot. Next week someone rebuilds it by hand.
- **How do we stop depending on a chat session?** A report that exists only because someone prompted an AI on Monday is not a process. It has to run every day, on its own.
- **Where are the metrics and decisions written down?** Which revenue definition, which filters, which targets — in a versioned spec, not in someone's head.
- **Where do all these reports live?** Not scattered across chat threads, inboxes and download folders.
- **How does each reader see only their own numbers?** A store manager sees their store; a regional lead sees their region.
- **How does AI build reports fast — and get the numbers right?** A generic chat guesses column names and metric definitions. It needs your model, your templates and a way to hand the result over.

Dixi is our answer: **let AI do what it does best — design the report — and give everything after that a proper home.**

| The question                       | What Dixi does                                                                 |
|------------------------------------|--------------------------------------------------------------------------------|
| Share without exposing raw data    | Reports are served behind sign-in; each reader receives only the data they may see |
| Keep it up to date                 | Read-only connectors and a scheduler refresh the data; every refresh is a new data period |
| Don't depend on a chat session     | AI builds the report once; after that it runs as a daily workflow, no AI needed |
| Write down metrics and decisions   | A `spec.json` per report and a shared semantic layer, reviewed before publishing |
| One place for every report         | Workspaces, one permanent link per report, version history                     |
| Right people, right numbers        | Row-level security per person or group, with a “view as” preview               |
| Fast, correct reports from AI      | A Claude skill/plugin and an MCP server for Claude and ChatGPT: the AI reads your semantic layer and templates, builds the report and submits it to Dixi as a preview — one review, then publish |

## Build with AI, publish in one step

Ask in plain language — *“weekly revenue by region vs. last year, one page, mobile-friendly”* — and your AI does the rest:

1. **Reads your model** – metrics, dimensions and access rules come from Dixi through MCP, so the AI uses your definitions instead of guessing.
2. **Builds from your templates** – charts, layout and brand stay consistent across reports.
3. **Submits to Dixi** – the report arrives as a preview with its `spec.json` and queries; nothing goes live yet.
4. **You review and publish** – one click gives it a permanent link, a refresh schedule and row-level access.

Works with **Claude** (Dixi skill/plugin + MCP), **ChatGPT** and any MCP client. No MCP? Dixi writes a brief to paste into any chat and checks the answer the same way. See [docs/mcp.md](docs/mcp.md).

## What Dixi is

Dixi is the **last mile** between your AI and your readers. It is not another drag-and-drop tool and not another text-to-SQL engine —
it is the place where an AI-built report gets a permanent link, a trusted metric layer, per-reader access and a refresh schedule.

```
Your data ──read-only──► Semantic layer ──► AI drafts the report (MCP)
                                                   │
                                            Review & publish
                                                   │
                     One link · auto-refresh · row-level access ──► Web · mobile · email · Telegram
```

## What is inside a report

Every report is a small package of text files, so it can be reviewed, versioned and moved:

```
sales-monthly/
├── spec.json            queries, dates, metrics, access, and the page: which chart shows which metric
├── queries/*.sql        read-only SQL
└── builder/report.html  optional: a page of your own, any HTML the AI can write
```

**Skills for the AI** come with it: a [Claude plugin](src/integrations/claude-plugin) with a report standard (charts, layout, phone screens,
number formats), a worked example and a checklist. Through MCP the AI looks up certified metrics, agrees the dates with you and has its
numbers compared with the SQL and the catalog **before** it submits. Dixi checks again before Publish and after every refresh.

**No Dixi yet?** [Three free report skills](skills) work with any database, CSV or Excel file and need no server: agree what each number means,
build the page, and let a script recalculate every figure on it. MIT licensed.

Details, with a full `spec.json`: [docs/report-structure.md](docs/report-structure.md).

## Quick start

```bash
git clone https://github.com/dixi-labs/dixi.git
cd dixi/src
./install.sh --local
```

The installer builds the image, creates the settings with random secrets and the account `admin`, and prints its password once.
Then open <https://localhost:8443> (accept the warning about the local self-signed certificate) and sign in.
Under *Getting started → Load samples* Dixi adds four sample reports for a fictional retailer, *Harbor Lane Market* — no real data needed.
Needs Docker with Compose v2 and `bash` (Linux, macOS, or Windows with WSL / Git Bash). Details: [docs/install.md](docs/install.md).

Then connect Claude, ChatGPT or any MCP client and ask it to build a report: see [docs/mcp.md](docs/mcp.md).

## Why teams pick Dixi

- **One permanent link per report** – every refresh becomes a new data period behind the same URL. No more `report_final_v3.html`.
- **One definition of every metric** – a semantic layer the AI builds on, so every report shows the same revenue.
- **Right people, right rows** – row-level security per person or group; each reader receives only their own rows, filtered on the server.
- **Auto-refresh** – scheduled data from BigQuery, PostgreSQL, MySQL, SQL Server, Google Sheets, CSV and more. Connections are read-only.
- **Alerts where people already are** – a message in Slack, Microsoft Teams or Telegram when a number crosses a limit, checked after every refresh.
- **AI-native, human-approved** – an MCP server lets agents read the model and propose reports; nothing goes live until someone reviews it. Publish shows every change and the old numbers next to the new ones; with **Approvals** on, a change that can alter numbers needs a second person.
- **Ask beside a report** – readers ask in their own language. Dixi calculates every number from the rows they may see; the AI only picks the calculation and writes the sentence. Uses your own key for Claude, OpenAI or a server in your network, and is off until you turn it on. [How it works](src/docs/customer/ai-assistant.md)
- **Move a report without losing trust in the numbers** – export the old report's data from Power BI, Tableau, Looker or Excel; Dixi compares it with the AI-built one, number by number, and holds Publish until every difference is corrected or accepted with a reason. [How it works](src/docs/customer/move-a-report.md)
- **Self-hosted** – runs on your own servers with Docker Compose; your data stays on your infrastructure. If you turn on the optional AI assistant, [this is what it sends](src/docs/customer/ai-assistant.md#what-leaves-your-server).
- **No per-viewer fees** – add as many readers as you like.

## How Dixi compares

|                              | Files by chat / email | Classic BI tool     | Text-to-SQL / GenBI | **Dixi**            |
|------------------------------|-----------------------|---------------------|---------------------|---------------------|
| Report built by AI           | yes                   | limited             | charts & answers    | **full HTML report** |
| One permanent link           | no                    | yes                 | varies              | **yes**             |
| Shared metric layer          | no                    | yes                 | yes                 | **yes**             |
| Each reader sees only their rows | no                | yes                 | varies              | **yes**             |
| Cost per extra reader        | 0                     | per seat            | varies              | **0**               |
| Runs on your servers         | –                     | often cloud-only    | varies              | **yes**             |

## Dixi is for you if…

- your team already asks Claude or ChatGPT to build reports, and now needs to **share them safely**;
- you send the same Excel / HTML file to many people every week and want **one link that updates itself**;
- different managers, stores or regions must see **only their own numbers**;
- you need to keep data **on your own infrastructure**.

Dixi is probably *not* for you if you need ad-hoc drag-and-drop exploration — a classic BI tool does that better.

## Open core: what is open source

| Open source (AGPL-3.0, this repo)                     | Commercial (planned)                       |
|-------------------------------------------------------|--------------------------------------------|
| Report publishing, permanent links, data periods      | Managed hosting at [usedixi.com](https://usedixi.com) |
| Semantic layer, row-level security, review & publish | Enterprise SSO / SCIM, audit exports        |
| Connectors, scheduler, MCP server                     | Priority support and SLAs                   |
| Delivery to web, email, Telegram                      | Commercial license (if AGPL does not fit)   |

Everything you need to run Dixi for your own team is in this repository.

## Privacy

Dixi keeps all data on your server. Once a day an admin-facing check reads `https://usedixi.com/version.json` to tell you when a newer
version exists; it sends nothing about your installation. Turn it off with `DIXI_UPDATE_CHECK=0`.

## Documentation

- **[usedixi.com/docs](https://usedixi.com/docs/)**: guides with search, from the first report to connecting your data and limiting rows
- [Install](docs/install.md) · [Connect your AI (MCP)](docs/mcp.md) · [What is inside a report](docs/report-structure.md) · [Architecture](docs/architecture.md) · [Design decisions](docs/decisions.md) · [Extensions](docs/extensions.md) · [Roadmap](ROADMAP.md)

## Community & contributing

Questions and ideas: [GitHub Discussions](https://github.com/dixi-labs/dixi/discussions).

Contributions are welcome — connectors, delivery channels, report templates, translations, docs.
Start with [CONTRIBUTING.md](CONTRIBUTING.md) and issues labelled
[`good first issue`](https://github.com/dixi-labs/dixi/labels/good%20first%20issue).
If Dixi is useful to you, a ⭐ helps others find it.

## About

Dixi is built and maintained by **Khoa Nguyen** (Master of Data Science) as an independent project. It started from a simple problem: AI could already build good HTML reports, but there was no safe way to share them, keep the numbers fresh, or make sure each person saw only their own rows.

## Security

Please report vulnerabilities privately — see [SECURITY.md](SECURITY.md).

## License

Dixi is licensed under the [GNU AGPL-3.0](LICENSE). The folder [`skills/`](skills) is under the [MIT License](skills/LICENSE).
The name “Dixi” and the Dixi logo are trademarks and are not covered by this license — see [TRADEMARK.md](TRADEMARK.md).
