# Extensions

Dixi has a small, optional extension mechanism. A separate package can be loaded at start-up to add limits, a license
page, extra Settings cards or an About line **without patching any file of this repository**. It exists so that hosted or
commercial layers can sit on top of the open build, unchanged.

With no extension installed, Dixi behaves exactly as documented elsewhere: every hook below has an "allow everything"
default, and a build that never sets `DIXI_EXTENSIONS` never loads anything.

## Loading

Set `DIXI_EXTENSIONS` to a comma-separated list of modules (default: empty):

```
DIXI_EXTENSIONS=/opt/extension/index.js,my-extension-package
```

- An entry that starts with `./`, `../`, `/` or a drive letter is a file or folder path (relative paths are resolved from
  the working directory, which is `app/` in the image).
- Anything else is a package name, resolved from the working directory and from `app/`.
- Each module is a CommonJS module that exports an **object**. Every hook is optional. An optional `name` is used in logs.

The loader **fails safe**. A module that cannot be loaded (missing, syntax error, not an object) is logged and skipped.
A hook that throws is logged once and treated as if it were not defined. Neither can stop Dixi from starting or serving.
Hooks are **synchronous** and sit on request paths: keep them fast and cache anything expensive. A hook that returns a
promise is ignored. Modules are loaded once, by `dixi-auth.js`, before `server.js` runs, so the same list applies to the
sign-in layer and to the engine.

When several extensions define the same hook, they are asked in the order listed; the first refusal wins, and lists
(cards, About lines) are concatenated.

## Hooks

| Hook | Called | Default (no extension) |
|---|---|---|
| `beforeCreateReport(ctx)` | Before a report is created | allowed |
| `beforeGrantEdit(ctx)` | Before someone gains edit or owner rights on a report | allowed |
| `allowSso(req)` | For each request that arrives in single sign-on mode | allowed |
| `allowHidePoweredBy()` | When `DIXI_POWERED_BY=off` is set | allowed |
| `settingsCards()` | When an admin loads the app | no extra cards |
| `onRequest(req, res, extra)` | For every request from a signed-in person, before the app's own routes | not handled |
| `info()` | When an admin loads the app | nothing added |

### `beforeCreateReport(ctx)`

Return a non-empty **string** to refuse; anything else allows. A refusal is sent to the client as HTTP **402** with
`{ "error": "<your message>" }`, and the report is not created.

`ctx`:

- `id`, `title` — the new report's code and name
- `user` — email of the person creating it
- `source` — `'package'` (a code package activated for the first time), `'external'` (an uploaded HTML report) or
  `'sample'` (Getting started → sample reports; a refused sample is skipped and the others still load)
- `reports` — ids of the existing reports, **not counting** previews and samples
- `editors` — emails of the people who can change reports today (admins, owners, editors)

Reports and edit rights that already exist are never touched by these hooks, so a limit can only stop growth.

### `beforeGrantEdit(ctx)`

Same return convention and the same 402. Called when a save would make someone an **editor or owner**, from the Sharing tab,
from "Set owner" and, once per report, from **Access → People & groups → Give access**.

`ctx`:

- `reportId`, `user` — the report and the person making the change
- `emails` — people this save would give edit or owner rights (named people and members of member-list groups)
- `domainRule` — `true` when the save gives edit rights to an email-domain rule or to everyone, which cannot be counted
- `reports`, `editors` — as above

### `allowSso(req)`

Dixi's own sign-in page has a single sign-on mode, chosen by the reverse proxy with the `x-dixi-signin: sso` header
(see `src/deploy/Caddyfile.sso`). When the request arrives in that mode, return `false` (or a string with the message) to
answer it with HTTP 402 instead. `/healthz` is never affected. `req` is the Node request.

### `allowHidePoweredBy()`

Return `false` to keep the "Powered by Dixi" badge even when `DIXI_POWERED_BY=off`. The reason is logged once. With no
extension, the switch works freely.

### `settingsCards()`

Return an array of `{ id, title, html }`. Each becomes a card on the Settings page, shown to admins above Backups. `html`
is inserted as is: it comes from code the operator installed, so escape anything that is not yours. At most 10 cards.
Cards are static HTML; for something interactive, link to a page or endpoint you serve with `onRequest`.

### `onRequest(req, res, extra)`

Called for every request from a **signed-in** person, after sign-in is verified and before the app's own routes.
`extra` is `{ url, user }` (`url` a parsed `URL`, `user` the verified `{ email, name, … }`). Return `true`, or just
write the response, to say the request is handled; otherwise return nothing and Dixi continues. Typical use: a license
page and the endpoint that saves a new key. Because it runs after sign-in, an extension cannot accidentally expose an
unauthenticated route; check `user` yourself for admin-only pages.

### `info()`

Return `{ edition, lines, notice }`, all optional text (shown escaped):

- `edition` — bold line under "Dixi <version>" in Settings → About
- `lines` — up to 8 small lines below it, for example who the install is licensed to
- `notice` — one line in the banner at the top of the app, for admins (for example a license about to end)

## A minimal extension

```js
// /opt/extension/index.js
module.exports = {
  name: 'example',
  beforeCreateReport(ctx) {
    if (ctx.reports.length >= 20) return 'This plan covers 20 reports. Delete one or upgrade to add more.';
  },
  info: () => ({ edition: 'Example plan', lines: ['Up to 20 reports'] }),
};
```

## Not covered

Extensions run inside the Dixi process with its permissions, like any code the operator installs; they are not a sandbox.
The hooks are deliberately few: they are the places where a paid or hosted layer needs to say "no" or add a page, not a
general plugin API. Anything else should go through the normal app (reports, MCP, the data folder) or a pull request.
