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
  <a href="docs/mcp.md"><b>Connect your AI →</b></a> &nbsp;·&nbsp;
  <a href="https://github.com/jawatakama96/dixi/discussions"><b>Discussions →</b></a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-4B3FDD"></a>
  <a href="docs/mcp.md"><img alt="MCP server" src="https://img.shields.io/badge/MCP-server-FF6B3D"></a>
  <a href="docs/install.md"><img alt="Self-hosted with Docker" src="https://img.shields.io/badge/self--hosted-docker%20compose-2496ED"></a>
  <a href="https://github.com/jawatakama96/dixi/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/jawatakama96/dixi?style=flat&color=4B3FDD"></a>
</p>

<p align="center">
  <img src="docs/assets/social-preview.png" alt="AI builds the HTML report. Dixi delivers the right numbers to the right people." width="860">
</p>

---

## What Dixi is

AI can build a polished HTML report in minutes. **Sharing it is where things break**: the file goes to everyone,
every reader sees every row, numbers differ from one file to the next, and next week you do it all again.

Dixi is the **last mile** between your AI and your readers. It is not another BI tool and not another text-to-SQL engine —
it is the place where an AI-built report gets a permanent link, a trusted metric layer, per-reader access and a refresh schedule.

```
Your data ──read-only──► Semantic layer ──► AI drafts the report (MCP)
                                                   │
                                            Review & publish
                                                   │
                     One link · auto-refresh · row-level access ──► Web · mobile · email · Telegram
```

## Quick start

```bash
git clone https://github.com/jawatakama96/dixi.git
cd dixi
cp .env.example .env
docker compose up
```

Open <http://localhost:8080> and sign in with the demo account printed in the logs.
The demo ships with sample data for a fictional retailer, *Harbor Lane Market* — no real data needed.

Then connect Claude, ChatGPT or any MCP client and ask it to build a report: see [docs/mcp.md](docs/mcp.md).

## Why teams pick Dixi

- **One permanent link per report** – every refresh becomes a new data period behind the same URL. No more `report_final_v3.html`.
- **One definition of every metric** – a semantic layer the AI builds on, so every report shows the same revenue.
- **Right people, right rows** – row-level security per person or group; each reader receives only their own rows, filtered on the server.
- **Auto-refresh** – scheduled data from BigQuery, PostgreSQL, MySQL, SQL Server, Google Sheets, CSV and more. Connections are read-only.
- **AI-native, human-approved** – an MCP server lets agents read the model and propose reports; nothing goes live until someone reviews it.
- **Self-hosted** – runs on your own servers with Docker Compose; your data never leaves your infrastructure.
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

## Documentation

- [Install](docs/install.md) · [Connect your AI (MCP)](docs/mcp.md) · [Architecture](docs/architecture.md) · [Roadmap](ROADMAP.md)

## Community & contributing

Questions and ideas: [GitHub Discussions](https://github.com/jawatakama96/dixi/discussions).

Contributions are welcome — connectors, delivery channels, report templates, translations, docs.
Start with [CONTRIBUTING.md](CONTRIBUTING.md) and issues labelled
[`good first issue`](https://github.com/jawatakama96/dixi/labels/good%20first%20issue).
If Dixi is useful to you, a ⭐ helps others find it.

## Security

Please report vulnerabilities privately — see [SECURITY.md](SECURITY.md).

## License

Dixi is licensed under the [GNU AGPL-3.0](LICENSE).
The name “Dixi” and the Dixi logo are trademarks and are not covered by this license — see [TRADEMARK.md](TRADEMARK.md).
