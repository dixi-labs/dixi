# Report skills: numbers people can rely on

Three skills that teach an AI assistant to build a data report whose numbers can be checked: agreed before they are calculated, calculated once, and
recalculated by a program before anybody sees them. Free, for any database, CSV or Excel file. **They need no Dixi, no account and no server.**

| Skill | What the AI does |
|---|---|
| [`report-numbers`](report-numbers/SKILL.md) | Looks at the source first, asks what each number means, agrees the dates, writes SQL without the usual traps, proves a total another way |
| [`report-page`](report-page/SKILL.md) | Picks the chart by the question and builds one self-contained HTML page that says what it shows, until when, and what is assumed |
| [`report-check`](report-check/SKILL.md) | Recalculates every number on the page from the data and lists what does not match |

Each works alone; together they cover a report from question to hand-over.

## The check is a program, not a promise

`report-check` comes with [a script](report-check/scripts/check_report.py) (Python 3.8 or later, one file, nothing to install, never goes online):

```
$ python check_report.py my-report

PROBLEMS: fix these
  - Card: Net revenue shows $1.31M
      The data gives 1,231,877.4.
  - Query “sales” returns 4 duplicate rows
      Expected one row per month, store. Twice: 2026-11-01 · Riverside. A join probably repeats rows, and every total is too high.
```
It also finds: comparisons of an unfinished month with a whole one, distinct counts added up, averages of averages, missing periods, one region in two spellings,
numbers stored as text, a last period that looks half loaded, and totals that differ from the source.

It cannot know whether a definition is the right one for your company, or whether the source is right. The skills make the AI ask you, and say what stayed open.

## Install

The skills follow the open [Agent Skills](https://agentskills.io) format: a folder with a `SKILL.md`.

- **Claude Code:** copy the three folders into `~/.claude/skills/` (all projects) or `.claude/skills/` (one project).
- **Another assistant that reads Agent Skills:** copy them into its skills folder; its documentation names it.
- **A chat without skills:** paste the text of the `SKILL.md` you need before your request, and attach your data.

Then ask as usual: *“Make a monthly sales report from orders.csv for the regional managers.”*

A finished example: [`report-check/assets/example`](report-check/assets/example) (fictional shop, all files).

## And after the report is built?

An HTML file is a snapshot, and it carries all its data. If the report has to refresh by itself, keep its history, or show each reader only their own rows,
publish it with [Dixi](https://github.com/dixi-labs/dixi). The definitions in `spec.json` use the same format, so they move over as they are.

## Tests

`python -m unittest discover -s skills/tests` breaks the example in every way listed above and expects the script to say so.

## License

Everything in this folder is under the [MIT License](LICENSE): use it, change it, build it into your own product. The rest of the repository has its own license.
