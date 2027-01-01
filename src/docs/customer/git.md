# Keep reports in git

Send reports to Dixi from a git repository, by hand or from CI.

**For** teams that keep their reports in git. The files of a report are text: the queries, the numbers and the page. With one small
command you send them to Dixi, by hand or from CI (GitHub Actions, GitLab CI).

**A push makes a draft.** Readers see nothing until a person publishes it in Dixi. Before that, Dixi shows what changes, the
published numbers beside the new ones, and who must approve, as for every other draft.

## What you need

- Node 18 or later on the computer or the CI image. Nothing else is installed.
- **Editor** access on the reports. To create a report, the same right as in Dixi.
- A token: **Account → AI access → Tokens**, scope **Read and propose changes**. Copy it when it is shown; it is not shown again.
- The command: **Account → AI access → Reports in git → Download dixi.mjs**. Commit this file next to your reports, so that every
  computer and every CI job runs the same one. After an upgrade of Dixi, download it again.

The command reads two environment variables:

```bash
export DIXI_URL=https://dixi.example.com     # the address of your Dixi
export DIXI_TOKEN=...                        # your token
```

Never write the token in a file of the repository or in the command itself.

![Account, AI access: the command to download, the address to set, and the tokens](img/git-setup.png)

## The folders

```text
dixi.mjs
reports/
  sales/                    the folder name is the code of the report, as in its link: …/r/sales
    spec.json               queries, dates, numbers and the page
    queries/main.sql        one SELECT or WITH statement per file
    README.md               your notes; not sent
  stores/
    spec.json
    queries/stores.sql
    builder/page.html       only for a report with an HTML page of its own
  loan-calculator/          an app without data: "type": "app", "queries": [], "builder": "builder/app.html"
    spec.json
    builder/app.html
```

Only `spec.json`, `queries/*.sql` and `builder/*.html` are sent. Any other file in `queries` or `builder` stops the push, and so
does a file that is a link. A report folder that is a link is refused. Two files whose names differ only in upper and lower case are refused too,
because many computers keep only one of them. A report that contains code which runs on the server (`.mjs`) cannot be kept in git with this command: an
admin changes it in Dixi.

Connections, passwords, access, schedules and the data itself are not in these files. They stay in Dixi.

## First: get an existing report

```bash
node dixi.mjs pull sales reports
git add reports/sales
git commit -m "Sales report as published"
```

`pull` writes the **published** version to `reports/sales`. For a new report that was never published, it writes your draft and says so. It does not overwrite files that are not committed, unless you add `--force`.
When a file differs only in upper and lower case (`Main.sql`, `main.sql`), it gets the name it has in Dixi, and the command shows the `git mv` for it.

## Send a change

```bash
git commit -am "Returned orders no longer count"
node dixi.mjs push reports --dry-run     # check only, nothing is stored
node dixi.mjs push reports               # make the drafts
node dixi.mjs status sales               # what is published, what waits, who must approve
```

`push reports` sends every report in the folder; `push reports/sales` sends one. For each report Dixi answers one of these:

| Answer | Meaning |
|---|---|
| draft v7 made | The preview is being built. Open **Library → Drafts** in Dixi, check it, and publish it |
| no change | Dixi has the same files, published or in the waiting draft. Nothing is made |
| WARNING, row-level security | The change removes a limit on the rows that people see. Also shown by `--dry-run`. The push is not refused: read it |
| refused | The reason follows, with the file. The other reports are still sent |

- The reason that reviewers read is the message of the last commit that changed the report. To write another one, add
  `--note "Finance asked for net amounts"`.
- `--wait` waits until the preview is built and fails when the build fails, for example because of an error in the SQL. It also waits for an
  earlier preview of the same report.
- A draft of **somebody else** is not replaced. Publish or discard it in Dixi first, or add `--replace`. Your own waiting draft is
  replaced by the new one, and the command says so.
- A page sent with the command cannot contact other addresses, in the draft and after publishing. The command names those it finds. A page with WebRTC, `preconnect` or `speculationrules` is refused. Put fonts, scripts and pictures into the
  page, or see [publish-a-report.md](publish-a-report.md#pages-that-use-other-addresses).
- If the preview of your draft failed, push the same files again to build it again, for example after the source is back. This makes a new draft.
- If the published version was changed in Dixi and not in git, the command warns you. Run `pull` first, otherwise your draft undoes that change.

Exit codes: `0` done, or nothing to do · `1` a report was refused · `2` wrong use · `3` Dixi did not answer or refused the token.

## What Dixi shows

The draft and **History** show the name of the token that sent the files, so give each token a clear name, for example `CI reports`. They also show the commit, the branch and the commit message, with a link to the commit and the address it leads to,
when the address of the repository starts with `https://`. If the files were not the same as in the commit, they say **with uncommitted changes**.

![A draft from git: the token, the commit and its message, what changed, and the numbers before and after](img/publish-changes.png)

The **sender is the owner of the token**. Anyone can write any name in a git commit, so Dixi does not show the author of a commit and
never uses it for an approval.

The command accepts only a token that you create yourself. An AI app that signed in to Dixi sends reports with its own tools, and its drafts are
marked **via AI**. Do not give your token to an AI: its drafts would come from you.

## From CI

Before you start:

1. Consider an own Dixi account for CI, for example `reports-ci@example.com`, with Editor access on these reports only. Sign in with it once
   and create the token there. The drafts then come from that account, and with **Settings → Approvals** on, a report owner or an
   admin must approve the changes that can alter numbers.
2. Store the token as a **secret** of the CI system. Anyone who can change the CI files of the repository can use it: limit who can.
   With the token a person can read these reports and send drafts, but cannot publish.
3. The CI job must be able to reach Dixi. If Dixi is only open inside your network, use a runner in your network.

### GitHub Actions

**Settings → Secrets and variables → Actions**: add the secret `DIXI_TOKEN` and the variable `DIXI_URL`. Then create
`.github/workflows/dixi.yml`:

```yaml
name: Dixi reports
on:
  pull_request:
    paths: ["reports/**"]
  push:
    branches: [main]
    paths: ["reports/**"]
permissions:
  contents: read
concurrency: dixi-${{ github.ref }}
jobs:
  reports:
    # A pull request from a fork does not get the secret.
    if: github.event_name == 'push' || github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    env:
      DIXI_URL: ${{ vars.DIXI_URL }}
      DIXI_TOKEN: ${{ secrets.DIXI_TOKEN }}
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0        # the whole history, to find the commit that changed each report
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Check
        if: github.event_name == 'pull_request'
        run: node dixi.mjs push reports --dry-run
      - name: Send the drafts
        if: github.event_name == 'push'
        run: node dixi.mjs push reports --wait
```

### GitLab CI

**Settings → CI/CD → Variables**: add `DIXI_URL`, and `DIXI_TOKEN` as **Masked**. A variable that is also **Protected** reaches protected
branches only; the check on merge requests then has no token. In `.gitlab-ci.yml`:

```yaml
dixi-check:
  image: node:22
  variables: { GIT_DEPTH: "0" }
  script: node dixi.mjs push reports --dry-run
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
      changes: ["reports/**/*"]

dixi-push:
  image: node:22
  variables: { GIT_DEPTH: "0" }
  script: node dixi.mjs push reports --wait
  resource_group: dixi
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH && $CI_PIPELINE_SOURCE == "push"
      changes: ["reports/**/*"]
```

The log of a CI job shows no figures of a report, only how many changes there are and how many can alter numbers.

## Go back

- **A draft you no longer want:** discard it in Dixi, and revert the commit in git. Otherwise the next push makes the draft again.
- **A published change:** `git revert <commit>` and push. The draft contains the earlier files; publish it.
- **In a hurry:** in Dixi, **History → Use this version** goes back to an earlier published version at once. Then revert the commit in git too,
  because the next push offers the newer files again.

## The dates a report reads

A new report that reads a connection must say from which day to which day each refresh reads. In `spec.json`:

```json
"period": { "window": "month", "until": "now", "history": true, "compare": "previous_month" }
```

- `window`: `day`, `week`, `month`, `quarter`, `year`, `7_days`, `30_days`, `12_months`, `all`, or `state` when the source only knows its current state.
- `until`: `now`, `yesterday` or `last_month`.
- `history`: `false` when the source cannot return an earlier date.
- In the SQL: `col >= '{{from}}' AND col < '{{to}}'`; for DATE columns `{{from_date}}` and `{{to_date}}`.

The easiest way to a first package is **Library → ＋ Add → Build with AI**. Publish the report, then `pull` it.

## Limits

- One report: 30 files, 5.8 MB together. A reverse proxy of your own may allow less for `/mcp`; raise it to 6 MB.
- 10 drafts per report per day and 5 new reports per token per day. A push without a change does not count.
- A token ends after at most 365 days. Create a new one in time and replace the secret.
- The name and the memory of an existing report are changed in Dixi. In `spec.json`, `title` is only the heading of a page that Dixi draws, and
  `heapMb` has no effect. The command says so when they differ.
- Two copies of a report are not merged. The files you push replace the whole package.
- With `DIXI_MCP=0`, AI access and this command are both off.

## Common problems

| Message | What to do |
|---|---|
| Dixi refused the token | It is wrong, expired or revoked. Create a new one under **Account → AI access** |
| This token is read-only | Create a token with the scope **Read and propose changes** |
| You need Editor access | Ask the report owner. A token never gives more than its owner has |
| leads to another address, probably a sign-in page | The proxy in front of Dixi must let `/mcp` through without its own sign-in. See [install.md](install.md#6-public-addresses) |
| cannot be reached: self-signed certificate | Set `NODE_EXTRA_CA_CERTS` to the file with your company's certificate |
| DIXI_URL must start with https:// | Without https the token can be read on the way. In a closed network you can accept that with `DIXI_ALLOW_HTTP=1` |
| The git command needs a personal token | The token belongs to an app that signed in. Create one under **Account → AI access → Tokens** |
| The answer of Dixi is not complete | Nothing was changed on your computer. Try again; if it stays, check `DIXI_URL` and the proxy in front of Dixi |
| no commit holds this report yet | Commit the files, or add `--note "why"`. In a container, git may refuse a folder of another user: `git config --global --add safe.directory "$PWD"` |
| The preview is still building | Wait until the previous draft is built, then push again, or use `--wait` |

## Next

- What is inside a report: [the files](https://usedixi.com/docs/report-structure)
- How a draft is published: [publish-a-report.md](publish-a-report.md)
