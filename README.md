<a id="readme-top"></a>

<p align="center">
  <img src="docs/assets/logo.png" alt="Dixi" width="88">
</p>

<h1 align="center">Dixi</h1>

<h3 align="center">BI after drag-and-drop.</h3>

<p align="center">
  Open-source, self-hosted BI. AI builds the report, or you explore the data and build it yourself.<br>
  You publish it as one link that stays up to date and shows each person only their own rows.
</p>

<p align="center">
  <a href="https://usedixi.com/app/"><img src="docs/assets/button-demo.svg" alt="Open the live demo" height="48"></a>
  <a href="https://github.com/dixi-labs/dixi"><img src="docs/assets/button-star.svg" alt="Star Dixi on GitHub" height="48"></a>
</p>

<p align="center">
  The demo needs no sign-up. If you like Dixi, press <b>☆ Star</b> at the top of this page: it helps other people find it.
</p>

<p align="center">
  <a href="https://usedixi.com"><b>usedixi.com</b></a> &nbsp;·&nbsp;
  <a href="#quick-start"><b>Quick start</b></a> &nbsp;·&nbsp;
  <a href="https://usedixi.com/docs/"><b>Docs</b></a> &nbsp;·&nbsp;
  <a href="https://github.com/dixi-labs/dixi/discussions"><b>Discussions</b></a>
</p>

<p align="center">
  <a href="https://github.com/dixi-labs/dixi/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/dixi-labs/dixi/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-4B3FDD"></a>
  <a href="examples"><img alt="Examples in Python" src="https://img.shields.io/badge/examples-Python-3776AB"></a>
  <a href="docs/mcp.md"><img alt="MCP server" src="https://img.shields.io/badge/MCP-server-FF6B3D"></a>
</p>

<p align="center">
  <img src="docs/assets/demo.gif" alt="Tell your AI what you need and it builds the whole report; trace every number to its table; see what changes before it goes live; share it with people, groups, guest links and workspaces; two managers open the same link and see their own rows; or explore the data yourself" width="860">
</p>

## What makes Dixi different

|  | A classic BI tool, usually | **Dixi** |
|---|---|---|
| Who builds the report | You, visual by visual, or the vendor's own AI | **Any AI you choose**: Claude, ChatGPT or another [MCP](docs/mcp.md) client. Or you, by hand |
| What it can look like | The visuals of that tool | **Any web page**: the layout, charts and text you ask for |
| Before a change goes live | Somebody saves, and readers see it | **A draft with the old and new numbers side by side.** [A person publishes](src/docs/customer/publish-a-report.md) |
| One meaning per metric | Shared definitions | Shared definitions, and [a report that calculates a certified metric differently](src/docs/customer/metrics-catalog.md) **is flagged before it is published** |
| Is the number still right? | Somebody notices that it is not | **Checked every night** against [figures you enter from your closed books](src/docs/customer/reference-figures.md) |
| Last month's report | Shows today's data | **Can be kept and locked** [as it was reported](src/docs/customer/refresh-a-report.md#keep-earlier-versions-snapshots) |
| 500 people open it | Queries for each view, often a license for each person | **One run for everyone.** A scheduled report sends no query when it is opened, and there is no fee per reader |
| What you own | A file that needs that tool | **Text**: SQL, JSON and HTML, [in git](src/docs/customer/git.md) if you like |

## And what you expect from a BI tool

- **[Explore](src/docs/customer/explore-data.md).** Drag fields, or ask in words, to build a chart. Drill down, compare, add calculated fields, cohorts and forecasts.
  Save the analysis, share it, or turn a dashboard of charts into a report without AI.
- **[Row-level security](src/docs/customer/data-scopes.md).** One table says who sees which rows, for every report and model that uses it. Add people and groups by hand, upload an Excel
  file, or sync the table from your own database every day. Rows are removed on the server, before the page is sent.
- **[Workspaces](src/docs/customer/share-a-report.md#workspaces).** Put many reports behind one link, with a menu grouped by team or topic. Each person finds only the reports shared with them.
- **[Sharing](src/docs/customer/share-a-report.md).** Give people or groups a role: viewer, editor or owner. Links for people without an account expire and can be revoked.
- **[Refreshes and alerts](src/docs/customer/schedule-a-report.md).** Dixi runs the queries on a schedule, without AI. It sends reports by email and alerts to Slack,
  Teams and Telegram.
- **[Your data sources](src/docs/customer/connect-your-data.md).** BigQuery, Databricks, Snowflake, PostgreSQL, MySQL, SQL Server, Oracle, ClickHouse, Trino, Redshift and Athena (both beta),
  Google Sheets, Excel 365, and CSV, Parquet and JSON files, also on S3 and Google Cloud Storage. No database? [Collect data](src/docs/customer/data-entry.md) with uploads and forms.

| Explore your data | Decide who sees which rows |
|:---:|:---:|
| <a href="src/docs/customer/img/explore.png"><img src="src/docs/customer/img/explore.png" alt="Explore: fields on the left, the chart in the middle, chart types on the right" width="410"></a> | <a href="src/docs/customer/img/scopes.png"><img src="src/docs/customer/img/scopes.png" alt="Data scopes: groups see all data, store managers see one region; add access by hand, from a file or from a database" width="410"></a> |
| **Many reports behind one link** | **See what changes before you publish** |
| <a href="src/docs/customer/img/workspace.png"><img src="src/docs/customer/img/workspace.png" alt="A workspace: four reports in two groups in the menu, one of them open" width="410"></a> | <a href="src/docs/customer/img/publish-changes.png"><img src="src/docs/customer/img/publish-changes.png" alt="The Publish dialog: the changed filter, and published numbers next to those of the draft" width="410"></a> |

Dixi is young, and younger than the classic tools for deep analysis: [the vision](docs/vision.md#where-we-are) says what works today and what is missing.
Those gaps are the best places to help.

## Quick start

```bash
git clone --branch v1.5.2 https://github.com/dixi-labs/dixi.git
cd dixi/src
./install.sh --local
```

Open <https://localhost:8443>, accept the warning about the self-signed certificate, and sign in as `admin` with the password the
installer prints. **Load samples** adds four reports of a fictional retailer. Then build
[your first report](src/docs/customer/first-report.md) with any AI chat; you need no database.

Needs Docker with Compose v2 and `bash` (Linux, macOS, or Windows with WSL or Git Bash). For a server: [docs/install.md](docs/install.md).

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/how-it-works-dark.svg">
  <img alt="How Dixi works: ask an AI, or lay out a dashboard with charts from Explore; the AI builds the draft; a person publishes; each reader sees only their own rows" src="docs/assets/how-it-works.svg">
</picture>

- **A report is text**: a `spec.json`, SQL files and an HTML page. You can [read, compare and restore](docs/report-structure.md) every version.
- **One container, no database to run.** One Node.js process that keeps its state in files. That also sets
  [the limits](docs/architecture.md#how-far-it-goes): one server, no cluster.
- **Few parts.** TypeScript, no web framework, six runtime dependencies and about 700 tests.
  [Which file to open for what](docs/architecture.md#want-to-change-something-open-this-file).

## For data people

- **Notebooks.** [A small Python client](examples/python) reads the data behind a report, with row-level security applied, and can send a report back as a draft.
- **dbt.** Dixi [imports](src/docs/customer/metrics-catalog.md#7-import-from-dbt) tables, keys and metrics from `manifest.json`. What it cannot translate exactly, it leaves out and tells you why.
- **Coming from another tool?** [Rebuild a report](src/docs/customer/move-a-report.md) from Power BI, Tableau, Looker or Excel and compare every number with the old one.
- **[Three free report skills](skills)** teach your AI to agree on numbers, build the page and check it against the data. MIT licensed, they work without Dixi.

## Where your data goes

Dixi runs on your server and stores its data there. An AI that you connect can read what the signed-in person may query, and those results go to
its provider. The [AI assistant](src/docs/customer/ai-assistant.md#what-leaves-your-server) beside a report is off until you turn it on. Once a day Dixi
reads `https://usedixi.com/version.json` to look for a new version; it sends nothing about your installation (`DIXI_UPDATE_CHECK=0` turns it off).

## More

- [Examples](examples) · [Architecture](docs/architecture.md) · [Design decisions](docs/decisions.md) · [What is inside a report](docs/report-structure.md) · [Extensions](docs/extensions.md) · [Roadmap](ROADMAP.md) · [Vision](docs/vision.md)
- [Release notes](src/docs/customer/release-notes.md) · [Report a vulnerability](SECURITY.md)
- [Contributing](CONTRIBUTING.md): connectors, templates, translations and docs are welcome.

Dixi is built and maintained by **[Khoa Nguyen](https://www.linkedin.com/in/nguy%E1%BB%85n-khoa-288957134/)** as an independent project. Everything you need to run it for your own team is in this repository,
under the [GNU AGPL-3.0](LICENSE). Managed hosting and a commercial license are planned. The name and the logo are [trademarks](TRADEMARK.md).

---

<p align="center">
  <b>If Dixi saved you time, <a href="https://github.com/dixi-labs/dixi">star the repo</a> ⭐. It helps other people find it.</b>
</p>

<p align="center">
  <a href="https://usedixi.com/app/"><b>Open the live demo</b></a> &nbsp;·&nbsp;
  <a href="#quick-start"><b>Quick start</b></a> &nbsp;·&nbsp;
  <a href="https://github.com/dixi-labs/dixi/discussions"><b>Ask a question</b></a> &nbsp;·&nbsp;
  <a href="#readme-top"><b>Back to top</b></a>
</p>
