# Working on Dixi with an AI assistant

Rules for AI coding tools (Claude Code, Codex, Cursor, Copilot…) and for the people who use them. The person who opens the pull request
answers for every line in it: read what the AI wrote before you send it.

## Read first

- [CONTRIBUTING.md](CONTRIBUTING.md): how to run Dixi, branch names, pull requests, the CLA.
- [docs/architecture.md](docs/architecture.md#want-to-change-something-open-this-file): which file to open for each screen and feature.
- [docs/decisions.md](docs/decisions.md): why Dixi is built this way. A change that goes against one of these needs an issue first.
- The comment at the top of the file you change, and one or two files next to it.

## Commands

Node.js 22. Run them in `src/app/`:

```bash
npm ci
npm run check     # ESLint and the types
npm test          # builds, then runs all tests
```

One test file, after `npm run build`: `cd ../build && node --test test/scopes.test.js`.

Edit `src/app/`, never `src/build/`: the build writes that folder again each time.

## Rules that matter most

1. **Rights are checked on the server**, in every address, before anything is read or changed. Hiding a button is not a check.
2. **Rows a person may not see never leave the server.** Row rules live in one place, **Access → Row-level security** (`access/scopes.ts`, `access/rls.ts`): do not add
   a second one. A scope of `null` means every row, an empty list means no row (`types/access.ts`).
3. **AI proposes, a person publishes.** What comes in through MCP is a draft. No MCP tool publishes a report.
4. **No new dependency, framework or bundler** without an issue first. Charts are drawn by Dixi as SVG.
5. **Books are never lost.** State that Dixi cannot work without is saved with `lib/ledger.ts`, other files with `lib/atomic.ts`. Answer “saved” only after the save.
6. **A child process asks for its memory first**: use `children.run` (`lib/children.ts`), not a bare `spawn`.
7. **Invented data only**, in code, tests, docs and pictures. The examples use a fictional shop, Harbor Lane Market. No real company, person, key or project id.

## Where code goes

- One folder per area (`reports/`, `explore/`, `access/`…), server code in `name.ts` and its screen in `name.client.ts` beside it. The root of `app/` holds the entry
  points only.
- `lib/` needs nothing else of Dixi. `cockpit-core/` is for the cockpit only; everything else asks `cockpit.ts`. Nothing imports `server.ts`.
- A module with its own addresses has `init({ … })`, which gets what it needs from `server.ts`, and `api(req, res, url, user)`, which returns `true` when it
  answered. Read the body and answer with `lib/http-util.ts`; do not copy those helpers.
- No dependency cycles. No file over 1,500 lines, 500 in `cockpit-core/`: split by topic before that.

`test/architecture.test.js` checks most of this. If it fails, move the code; do not loosen the test.

## Style

There is no formatter. Write like the file you are in, and do not reformat lines you did not change: it hides the real change.

- Two spaces, semicolons, single quotes. Lines are often long here; stay under about 160 characters in new code.
- **Server:** `const` and `let`, arrow functions, `async`/`await` or promises as the file does. Imports name the file that runs: `import scopes = require('../access/scopes.js')`
  or `import { mail } from '../lib/http-util.js'`. Type imports use `import type`.
- **Screens** (`cockpit-ui/`, `*.client.ts`): scripts without import or export, no `enum` or `namespace`. They use `var` and `function`; keep to that in an existing file. The files
  of `cockpit-ui/` share one scope, so names must be unique across the folder. [`cockpit-ui/index.ts`](src/app/cockpit-ui/index.ts) explains it.
- **Shared parts** (most of `query/` and `viz/`, listed in `tsconfig.shared.json`) also run in the page: nothing from Node.js in them.
- **Types:** older code uses `any` and `Dict` a lot. In new code name the type (`types/`), and do not add `@ts-ignore`.
- **Names:** short and plain, in English: `refreshPlan`, `canEdit`. Not `dataManagerHelper`.
- **Comments** say *why*, or what goes wrong otherwise, in plain English sentences. Every file starts with a comment that says what it does.
- **Errors** say what happened and what to do next: `A refresh is in progress. Wait until it finishes, or stop it.` The usual codes: 403 no right, 404 not there,
  409 conflict, 422 wrong input.

## Text on screen

- English in the source. A new sentence does not need translations to be merged; without one it shows in English. Translations are in `src/app/i18n/`, with the
  English text as the key.
- Data from people goes through `esc()` before it goes into HTML.
- In screens that build sentences around data, mark names and values with `DIXI_I18N.own()` and the phrases around them with `DIXI_I18N.part()`, so that a column called “Rows” is
  not translated. `system/dixi-i18n.ts` explains it.
- Colours come from the variables in `cockpit-ui/cockpit.css` (`var(--brand)`), so that light and dark both work. Check both.

## Tests

- `node:test` and `node:assert`, in `src/app/test/`, plain JavaScript. No other test library.
- A bug fix comes with a test that fails without it. A new right comes with a test of the person who does **not** have it.
- Test names are sentences that say what holds: `'a viewer cannot see the draft'`.
- A test starts its own server on a free port (`test/lib/port.js`) with its own data folder, and cleans up. `npm test` needs no network and no database.
- On Windows one test of `scopes.test.js` (“the daily run…”) fails with `EBUSY`. That is known, and it passes on Linux, where CI runs.
- Never skip, delete or weaken a test to make the build pass.

## Before you open the pull request

- [ ] `npm run check` and `npm test` pass. Say so only if you ran them.
- [ ] One change, no unrelated clean-up, no files you made for yourself.
- [ ] The guide in `src/docs/customer/` says the same as the screen, if you changed what people see.
- [ ] You can explain every line. Name any code that comes from somewhere else, with its license.
- [ ] A security hole goes to [SECURITY.md](SECURITY.md), not into an issue or a public pull request.
