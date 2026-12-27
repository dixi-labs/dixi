<p align="center">
  <img src="docs/assets/logo.png" alt="Dixi" width="88">
</p>

<h1 align="center">Dixi</h1>

<h3 align="center">BI after drag-and-drop.</h3>

<p align="center">
  Describe a report, draw it, write it in SQL or compute it in a notebook. The result is one thing:<br>
  a report in plain text that refreshes itself, explains its numbers and shows each person only their own rows.
</p>

<p align="center">
  <a href="https://usedixi.com"><b>Live demo</b></a> &nbsp;·&nbsp;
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
  <img src="docs/assets/demo.gif" alt="Describe a report, preview what the AI wrote, publish it, choose who sees which rows; two managers open the same link and see different numbers" width="860">
</p>

## Quick start

```bash
git clone --branch v1.5.1 https://github.com/dixi-labs/dixi.git
cd dixi/src
./install.sh --local
```

Open <https://localhost:8443>, accept the warning about the self-signed certificate, and sign in as `admin` with the password the
installer prints. **Load samples** adds four reports of a fictional retailer. Then build
[your first report](src/docs/customer/first-report.md) with any AI chat; you need no database.

Needs Docker with Compose v2 and `bash` (Linux, macOS, or Windows with WSL or Git Bash). For a server: [docs/install.md](docs/install.md).

## What we are building

A report starts from a question. AI does most of the building, and the people who work with data keep the tools they need to check it, change it and go
deeper. Dixi is open source and self-hosted, works with any AI, and is not finished: [the vision](docs/vision.md) says what works today and what is
missing. Those gaps are the best places to help.

## What you get

**Each reader gets only their rows.** Rows are removed on the server, before the page is sent, so nobody finds other people's numbers in
the source of the page.

<img src="src/docs/customer/img/first-report-two-people.png" alt="The same link opened by the managers of North and South: different stores and different numbers" width="720">

**AI proposes, a person publishes.** Connect Claude, ChatGPT or any [MCP](docs/mcp.md) client, or paste a brief into any chat. A report arrives as
a draft. Publish shows what changed, with the old numbers next to the new ones.

<img src="src/docs/customer/img/publish-changes.png" alt="The Publish dialog: the changed filter, and published numbers next to those of the draft" width="720">

**One link that stays up to date.** Dixi runs the queries on a schedule, without the AI. It reads BigQuery, Databricks, Snowflake, PostgreSQL,
MySQL, SQL Server, Oracle, ClickHouse, Redshift, Athena, Trino, Google Sheets, Excel 365, and CSV, Parquet and JSON files, also on S3 and Google Cloud Storage.

**One definition per metric.** The AI reads your certified metrics instead of guessing, and a report that calculates one differently is flagged.

<img src="src/docs/customer/img/metrics.png" alt="The metric catalog" width="720">

Also included: Explore for drag-and-drop analysis, alerts in Slack, Teams and Telegram, and
[moving a report](src/docs/customer/move-a-report.md) from Power BI, Tableau, Looker or Excel with its numbers compared.

## For data people

**Your notebook gets the same rows as you do.** The data behind a report is one call away, and Dixi applies row-level security before it answers:

```python
from dixi import Dixi                                  # examples/python/dixi.py, standard library only

sales = pd.DataFrame(Dixi(url, my_token).rows("sample-sales", "main.json"))      # 648 rows, three regions
north = pd.DataFrame(Dixi(url, north_token).rows("sample-sales", "main.json"))   # 216 rows, only North
```

[The notebook](examples/python/report-data-in-pandas.ipynb) goes on to test three simple forecasts and sends the best one back as a draft report.

**Numbers are recalculated, not trusted.** Try it on a report with three planted mistakes. It needs only Python, not Dixi:

```console
$ git clone https://github.com/dixi-labs/dixi.git && cd dixi
$ python skills/report-check/scripts/check_report.py examples/broken-report

PROBLEMS: fix these
  - Query “sales”: one region is written in 2 ways
      “North” / “north”. It is split into separate groups.
  - Card: Orders shows 20,919
      The data gives 19,919.
  - Card: Refund rate, change shows +0.29 pts
      The data gives -0.0029.
```

**dbt stays the source.** Dixi [imports](src/docs/customer/metrics-catalog.md#7-import-from-dbt) tables, keys and metrics from `manifest.json`. What it cannot
translate exactly, it leaves out and tells you why.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/how-it-works-dark.svg">
  <img alt="How Dixi works: ask an AI, or lay out a dashboard with charts from Explore; the AI builds the draft; a person publishes; each reader sees only their own rows" src="docs/assets/how-it-works.svg">
</picture>

Three ways to start, and all of them end in a draft that a person publishes:

- **Ask in words.** Tell Claude, ChatGPT or another AI what the report should show. A notebook or a script can send a draft too.
- **Design it first.** In the **Dashboard Builder**, place the charts and note on each one which metric it shows. **Build with AI** hands the layout and the notes to
  your AI, which asks about what is missing and writes the report.
- **Explore first.** Build charts from your data in **Explore** and add them to a dashboard. **Make report draft** turns it into a report with real numbers, without AI.
  **Continue with AI** hands that draft to your AI, which reads the charts and the notes you wrote on them, and sends the next version of the draft.

What is behind it:

- **A report is text**: a `spec.json`, SQL files and an HTML page. You can [read, compare and restore](docs/report-structure.md) every version.
- **One container.** One Node.js process that keeps its state in files; there is no database to run. That also sets
  [the limits](docs/architecture.md#how-far-it-goes): one server, no cluster.
- **Six runtime dependencies**: four database drivers, DuckDB for files, and the Anthropic SDK. TypeScript, no web framework.
- **About 700 tests**, many of them against a real server on an empty folder. CI also installs Dixi with Docker and runs the notebook.

New to the code? [Which file to open for what](docs/architecture.md#want-to-change-something-open-this-file).

## How it compares

|                                  | Files by chat or email | Classic BI tool  | Text-to-SQL        | **Dixi**             |
|----------------------------------|------------------------|------------------|--------------------|----------------------|
| Report built by AI               | yes                    | limited          | charts and answers | **full HTML report** |
| One permanent link               | no                     | yes              | varies             | **yes**              |
| Shared metric definitions        | no                     | yes              | varies             | **yes**              |
| Each reader sees only their rows | no                     | yes              | varies             | **yes**              |
| Cost per extra reader            | none                   | often a licence  | varies             | **none**             |
| Runs on your servers             | –                      | varies           | varies             | **yes**              |

For analysts, Explore has models, calculated fields, medians and percentiles, totals of totals, trend lines, cohorts, what-if parameters, forecasts and
saved analyses. It is younger than the classic tools: [the vision](docs/vision.md#where-we-are) lists what is still missing.

## Where your data goes

Dixi runs on your server and stores its data there. An AI that you connect can read what the signed-in person may query, and those results go to
its provider. The [AI assistant](src/docs/customer/ai-assistant.md#what-leaves-your-server) beside a report is off until you turn it on. Once a day Dixi
reads `https://usedixi.com/version.json` to look for a new version; it sends nothing about your installation (`DIXI_UPDATE_CHECK=0` turns it off).

## More

- [Examples](examples) · [Architecture](docs/architecture.md) · [Design decisions](docs/decisions.md) · [What is inside a report](docs/report-structure.md) · [Extensions](docs/extensions.md) · [Roadmap](ROADMAP.md) · [Vision](docs/vision.md)
- [Three free report skills](skills) for your AI, MIT licensed; they work without Dixi.
- [Release notes](src/docs/customer/release-notes.md) · [Report a vulnerability](SECURITY.md)
- [Contributing](CONTRIBUTING.md): connectors, templates, translations and docs are welcome.

Dixi is built and maintained by **Khoa Nguyen** as an independent project. Everything you need to run it for your own team is in this repository,
under the [GNU AGPL-3.0](LICENSE). Managed hosting and a commercial license are planned. The name and the logo are [trademarks](TRADEMARK.md).
