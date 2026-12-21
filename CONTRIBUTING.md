# Contributing to Dixi

Thanks for helping! This guide gets you from clone to pull request.

## Ground rules

- Be kind – see the [Code of Conduct](CODE_OF_CONDUCT.md).
- Open an issue or a discussion before large changes, so we agree on the approach first.
- Never commit real company data, credentials or API keys. Use the demo data in `examples/`.

## Run Dixi locally

```bash
git clone https://github.com/jawatakama96/dixi.git
cd dixi
cp .env.example .env
docker compose up        # or: npm install && npm run dev
```

## Project layout

```
src/
  server/        HTTP API, auth, publishing, scheduler
  connectors/    one folder per data source (BigQuery, Postgres, Sheets…)
  channels/      delivery channels (email, Telegram…)
  mcp/           MCP server and tools for AI agents
  web/           admin app and report viewer
examples/        demo data and sample reports
docs/            documentation
```

Details: [docs/architecture.md](docs/architecture.md).

## Good places to start

- **A new connector** – copy an existing folder in `src/connectors/`, implement `test()`, `listTables()` and `query()`.
- **A new delivery channel** – Slack, Microsoft Teams, Zalo…
- **A report template** – add it under `examples/templates/` with sample data.
- **Translations** – UI strings live in `src/web/i18n/`.
- **Docs** – anything that confused you is worth fixing.

Look for issues labelled `good first issue` or `help wanted`.

## Pull requests

1. Fork and create a branch: `feat/postgres-ssl`, `fix/rls-preview`.
2. Add or update tests; run `npm test` and `npm run lint`.
3. Keep PRs focused – one change per PR.
4. Describe *what* and *why*; add screenshots for UI changes.
5. Sign the Contributor License Agreement when the bot asks (once). See [CLA.md](CLA.md).

## Commit messages

Use short, imperative messages: `Add Snowflake connector`, `Fix RLS preview row count`.

## Questions

Ask in [Discussions](https://github.com/jawatakama96/dixi/discussions).
