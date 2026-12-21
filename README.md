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

## Why Dixi exists

Dixi started as an internal tool. Our managers had begun asking AI to build their reports as HTML — and the reports were good.

**Why HTML?** Because it can be anything: a dashboard, a one-page brief, a mobile scorecard, a custom chart no BI tool ships.
Design stops being the bottleneck — you describe what you need, and AI does the building and the polishing.

**Why not just use an enterprise BI platform** such as Power BI / Microsoft Fabric? We did. Costs grew with every
reader (per-user licences on top of paid capacity), heavy reports were slow to load or stalled at peak hours,
and every new layout had to fit inside what the tool's visuals allow. A static HTML report served from your own
server loads instantly, costs nothing per extra reader, and can look exactly the way the business needs.

Then the same questions came back, every week:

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
git clone https://github.com/dixi-labs/dixi.git
cd dixi/src
./install.sh --local
```

The installer builds the image, creates the settings with random secrets and the account `admin`, and prints its password once.
Then open <https://localhost:8443> (accept the warning about the local self-signed certificate) and sign in.
Under *Getting started → Load samples* Dixi adds three sample reports for a fictional retailer, *Harbor Lane Market* — no real data needed.
Needs Docker with Compose v2 and `bash` (Linux, macOS, or Windows with WSL / Git Bash). Details: [docs/install.md](docs/install.md).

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

## Privacy

Dixi keeps all data on your server. Once a day an admin-facing check reads `https://usedixi.com/version.json` to tell you when a newer
version exists; it sends nothing about your installation. Turn it off with `DIXI_UPDATE_CHECK=0`.

## Documentation

- [Install](docs/install.md) · [Connect your AI (MCP)](docs/mcp.md) · [Architecture](docs/architecture.md) · [Extensions](docs/extensions.md) · [Roadmap](ROADMAP.md)

## Community & contributing

Questions and ideas: [GitHub Discussions](https://github.com/dixi-labs/dixi/discussions).

Contributions are welcome — connectors, delivery channels, report templates, translations, docs.
Start with [CONTRIBUTING.md](CONTRIBUTING.md) and issues labelled
[`good first issue`](https://github.com/dixi-labs/dixi/labels/good%20first%20issue).
If Dixi is useful to you, a ⭐ helps others find it.

## About

Dixi is built and maintained by **Khoa Nguyen** (Master of Data Science), a product and data analyst at a corporate group. It started as an internal answer to a simple problem: leaders already had HTML reports built by AI, but no safe way to share them, keep the numbers fresh, or make sure each person saw only their own rows.

## Security

Please report vulnerabilities privately — see [SECURITY.md](SECURITY.md).

## License

Dixi is licensed under the [GNU AGPL-3.0](LICENSE).
The name “Dixi” and the Dixi logo are trademarks and are not covered by this license — see [TRADEMARK.md](TRADEMARK.md).
