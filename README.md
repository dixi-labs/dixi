<p align="center">
  <img src="docs/assets/logo.png" alt="Dixi" width="88">
</p>

<h1 align="center">Dixi</h1>

<h3 align="center">Your AI builds the report. Dixi makes sure each person sees only their own rows.</h3>

<p align="center">
  Open-source, self-hosted publishing for the HTML reports that Claude, ChatGPT and other AIs write:<br>
  one permanent link, scheduled refresh, agreed metrics, row-level security.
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
  <a href="docs/mcp.md"><img alt="MCP server" src="https://img.shields.io/badge/MCP-server-FF6B3D"></a>
</p>

<p align="center">
  <img src="docs/assets/demo.gif" alt="Describe a report, preview what the AI wrote, publish it, choose who sees which rows; two managers open the same link and see different numbers" width="860">
</p>

## Quick start

```bash
git clone --branch v1.2.0 https://github.com/dixi-labs/dixi.git
cd dixi/src
./install.sh --local
```

Open <https://localhost:8443>, accept the warning about the self-signed certificate, and sign in as `admin` with the password the
installer prints. **Load samples** adds four reports of a fictional retailer. Then build
[your first report](src/docs/customer/first-report.md) with any AI chat; you need no database.

Needs Docker with Compose v2 and `bash` (Linux, macOS, or Windows with WSL or Git Bash). For a server: [docs/install.md](docs/install.md).

## What you get

**Each reader gets only their rows.** Rows are removed on the server, before the page is sent, so nobody finds other people's numbers in
the source of the page.

<img src="src/docs/customer/img/first-report-two-people.png" alt="The same link opened by the managers of North and South: different stores and different numbers" width="720">

**AI proposes, a person publishes.** Connect Claude, ChatGPT or any [MCP](docs/mcp.md) client, or paste a brief into any chat. A report arrives as
a draft. Publish shows what changed, with the old numbers next to the new ones.

<img src="src/docs/customer/img/publish-changes.png" alt="The Publish dialog: the changed filter, and published numbers next to those of the draft" width="720">

**One link that stays up to date.** Dixi runs the queries on a schedule, without the AI. It reads BigQuery, Databricks, Snowflake, PostgreSQL,
MySQL, SQL Server, Google Sheets, Excel 365 and CSV.

**One definition per metric.** The AI reads your certified metrics instead of guessing, and a report that calculates one differently is flagged.

<img src="src/docs/customer/img/metrics.png" alt="The metric catalog" width="720">

Also included: Explore for drag-and-drop analysis, alerts in Slack, Teams and Telegram, and
[moving a report](src/docs/customer/move-a-report.md) from Power BI, Tableau, Looker or Excel with its numbers compared.

## How it compares

|                                  | Files by chat or email | Classic BI tool  | Text-to-SQL        | **Dixi**             |
|----------------------------------|------------------------|------------------|--------------------|----------------------|
| Report built by AI               | yes                    | limited          | charts and answers | **full HTML report** |
| One permanent link               | no                     | yes              | varies             | **yes**              |
| Shared metric definitions        | no                     | yes              | varies             | **yes**              |
| Each reader sees only their rows | no                     | yes              | varies             | **yes**              |
| Cost per extra reader            | none                   | often a licence  | varies             | **none**             |
| Runs on your servers             | –                      | varies           | varies             | **yes**              |

Explore covers everyday questions. If your team mainly builds dashboards by hand, a classic BI tool does that better.

## Where your data goes

Dixi runs on your server and stores its data there. An AI that you connect can read what the signed-in person may query, and those results go to
its provider. The [AI assistant](src/docs/customer/ai-assistant.md#what-leaves-your-server) beside a report is off until you turn it on. Once a day Dixi
reads `https://usedixi.com/version.json` to look for a new version; it sends nothing about your installation (`DIXI_UPDATE_CHECK=0` turns it off).

## More

- [Architecture](docs/architecture.md) · [Design decisions](docs/decisions.md) · [What is inside a report](docs/report-structure.md) · [Extensions](docs/extensions.md) · [Roadmap](ROADMAP.md) · [Why Dixi exists](docs/vision.md)
- [Three free report skills](skills) for your AI, MIT licensed; they work without Dixi.
- [Release notes](src/docs/customer/release-notes.md) · [Report a vulnerability](SECURITY.md)
- [Contributing](CONTRIBUTING.md): connectors, templates, translations and docs are welcome.

Dixi is built and maintained by **Khoa Nguyen** as an independent project. Everything you need to run it for your own team is in this repository,
under the [GNU AGPL-3.0](LICENSE). Managed hosting and a commercial license are planned. The name and the logo are [trademarks](TRADEMARK.md).
