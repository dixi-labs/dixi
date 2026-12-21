<p align="center">
  <img src="docs/assets/dixi-logo.svg" alt="Dixi" height="64">
</p>

<h3 align="center">The open-source publishing layer for AI-generated reports</h3>

<p align="center">
  Let Claude or ChatGPT build the HTML report. Dixi governs the numbers, the access and the delivery.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
  <a href="https://usedixi.com"><img alt="Website" src="https://img.shields.io/badge/web-usedixi.com-4F3FD6"></a>
  <a href="https://github.com/jawatakama96/dixi/discussions"><img alt="Discussions" src="https://img.shields.io/badge/chat-discussions-555"></a>
</p>

<p align="center"><img src="docs/assets/demo.gif" alt="Dixi demo" width="820"></p>

---

## Why Dixi

AI can build a good-looking HTML report in minutes. Sharing it is where things break:
the file goes to everyone, numbers differ from file to file, and next week you do it again.

Dixi sits between the AI and your readers:

- **One home for every report** – organised in workspaces, one permanent link per report.
- **One definition of every metric** – a semantic layer the AI builds on, so every report shows the same number.
- **Right people, right access** – row-level security per person or group.
- **Auto-refresh** – scheduled or live data from BigQuery, PostgreSQL, SQL Server, Google Sheets, CSV and more (read-only).
- **AI-native** – an MCP server so Claude, ChatGPT and other agents can read the model and draft reports for review.
- **Self-hosted** – runs on your own infrastructure; your data never leaves it.
- **No per-viewer fees** – add as many readers as you like.

## Quick start

```bash
git clone https://github.com/jawatakama96/dixi.git
cd dixi
cp .env.example .env
docker compose up
```

Open http://localhost:8080 and sign in with the demo account printed in the logs.
The demo ships with sample data (*Harbor Lane Market*), no real data needed.

Live demo: https://usedixi.com

## How it works

```
Your data ──read-only──► Semantic layer ──► AI drafts a report (via MCP)
                                              │
                                       Review & publish
                                              │
                         One link · auto-refresh · row-level access ──► Readers
```

See [docs/architecture.md](docs/architecture.md).

## Dixi vs. sending files vs. a BI tool

|                         | Files by chat / email | Classic BI tool        | Dixi                     |
|-------------------------|-----------------------|------------------------|--------------------------|
| Report built by AI      | yes                   | limited                | yes                      |
| One shared metric layer | no                    | yes                    | yes                      |
| Row-level access        | no                    | yes                    | yes                      |
| Cost per extra reader   | 0                     | per user               | 0                        |
| Runs on your servers    | –                     | usually cloud          | yes                      |

## Documentation

- [Install](docs/install.md)
- [Connect your AI (MCP)](docs/mcp.md)
- [Architecture](docs/architecture.md)
- [Roadmap](ROADMAP.md)

## Contributing

Contributions are welcome – connectors, delivery channels, report templates, translations, docs.
Start with [CONTRIBUTING.md](CONTRIBUTING.md) and issues labelled
[`good first issue`](https://github.com/jawatakama96/dixi/labels/good%20first%20issue).

## Security

Please report vulnerabilities privately – see [SECURITY.md](SECURITY.md).

## License

Dixi is licensed under the [GNU AGPL-3.0](LICENSE).
The name “Dixi” and the Dixi logo are not covered by this license – see [TRADEMARK.md](TRADEMARK.md).
