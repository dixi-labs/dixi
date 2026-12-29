# Contributing to Dixi

Thanks for helping! This guide gets you from clone to pull request.

## Ground rules

- Be kind – see the [Code of Conduct](CODE_OF_CONDUCT.md).
- Open an issue or a discussion before large changes, so we agree on the approach first.
- Never commit real company data, credentials or API keys. Use invented data, like the samples (`src/samples/`).

## Run Dixi locally

```bash
git clone https://github.com/dixi-labs/dixi.git
cd dixi/src
./install.sh --local     # needs Docker; then open https://localhost:8443
```

To run the tests you only need Node.js 22, no Docker:

```bash
cd dixi/src/app
npm ci
npm run check     # looks for mistakes: ESLint and the TypeScript types
npm test          # builds first, then runs the tests
```

Dixi is TypeScript in `src/app/`, the server and the screens. `npm run build` turns it into JavaScript in `src/build/`, and that is what runs, here and in the
Docker image: edit `src/app/`, never `src/build/`. A type error stops the build.

If many tests fail with «Dixi did not start» the computer is busy: build, then run fewer files at once in `src/build/` with
`node --test --test-concurrency=2 test/*.test.js`.

## Project layout

```
src/
  app/              the Dixi server (Node.js, TypeScript)
    cockpit-ui/     the admin app in the browser, one file per screen
    cockpit-api/    what the admin app asks the server, one file per screen
    cockpit-core/   the books and the rules behind it: access, periods, packages, schedule
    server-routes/  the report page, the workspace page, previews
    builder/        Dashboard Builder and its templates
    query/          SQL for the semantic layer
    i18n/           translations of the interface
    test/           tests
  deploy/           sign-in proxy settings (Caddy)
  integrations/     the plugin for Claude
  samples/          sample reports
skills/             free report skills for AI assistants (MIT), work without Dixi
examples/           a report with mistakes to find, a notebook and a small Python client
docs/               documentation
```

**Not sure where to start?** [docs/architecture.md](docs/architecture.md#want-to-change-something-open-this-file) lists which file to open for
each screen and feature.

**Working with an AI assistant?** [AGENTS.md](AGENTS.md) holds the code style and the rules it should follow. Claude Code, Codex, Cursor and others
read it by themselves. It is just as useful if you write the code yourself.

## Good places to start

- **A new connector** – `src/app/datasources/dixi-connect.mts` reads the source, `src/app/datasources/connectors.ts` holds its settings form.
- **A new delivery channel** – Slack, Microsoft Teams, Zalo…
- **A dashboard template** – a JSON file in `src/app/builder/templates/`.
- **Translations** – `src/app/i18n/<language>.json`; the key is the English text on screen.
- **Docs** – anything that confused you is worth fixing.

Look for issues labelled `good first issue` or `help wanted`.

## Pull requests

1. Fork and create a branch: `feat/postgres-ssl`, `fix/rls-preview`.
2. Add or update tests; run `npm run check` and `npm test` in `src/app/`.
3. Keep PRs focused – one change per PR.
4. Describe *what* and *why*; add screenshots for UI changes.
5. Sign the [Contributor License Agreement](CLA.md) when the bot asks. You sign once, with your GitHub account, and you keep your
   copyright. We cannot merge a pull request until everyone who wrote part of it has signed.
6. Say where any code you did not write yourself comes from, and under which license.

## Commit messages

Use short, imperative messages: `Add Snowflake connector`, `Fix RLS preview row count`.

## Questions

Ask in [Discussions](https://github.com/dixi-labs/dixi/discussions).
