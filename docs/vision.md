# Vision: BI after drag-and-drop

Dixi is building the next generation of BI, in the open. A report starts from what a person wants to know, AI does most of the building, and the
people who work with data keep every tool they need to check it, change it and go deeper. Drag-and-drop stays. It is one way in, no longer the only one.

We are not copying an existing BI tool with AI added on the side. We ask what a report should be when writing one takes minutes, and what must
stay true so that a company can rely on it.

## What a report becomes

| | A report until now | The report we are building |
|---|---|---|
| **Starts from** | An empty canvas and a list of visuals | A question, in words, a sketch, a chart or SQL |
| **Is made of** | Often a file that only its own tool can open | Text: queries, definitions and a page. People and AI can read it, compare it and put it back |
| **A number** | Shows a value | Can say what it means, how it is calculated and where it comes from |
| **A reader** | Looks, then asks a colleague | Asks beside the report, and goes on exploring from it, within the rows they may see |
| **Time** | Shows the latest state | Can keep each period, so last month's numbers can be opened as they were reported |
| **A change** | Often goes live when somebody saves | Arrives as a draft that shows which numbers move. A person publishes |

## Four ways in, one report

An analyst does not work in one way, so Dixi does not ask for it:

- **Say it.** Describe the report to Claude, ChatGPT or another AI. It reads your models and definitions through [MCP](mcp.md).
- **Draw it.** Drag fields in Explore, and build a dashboard from the charts.
- **Write it.** SQL, calculated fields, or the report's own files, kept in git.
- **Compute it.** A notebook reads the same rows and sends a report back as a draft.

Whichever way it starts, the result should be the same thing: one report package, with the same definitions, checks, access and history. Somebody can
start a report by talking and finish it in SQL.

## Principles

1. **AI proposes, a person publishes.** No AI tool can publish, delete or change who sees what.
2. **A number is calculated, never written.** AI chooses the calculation. Dixi runs it.
3. **One meaning per metric.** Definitions live outside the page, and a report that calculates one differently is flagged.
4. **Rows are removed on the server.** Nothing is hidden in the browser.
5. **Any AI, or none.** Everything AI does in Dixi can also be done by hand, and no provider is required.
6. **Yours to keep.** It runs on your server, reports are text, and leaving takes your files with you.

## Where we are

We would rather show the gaps than hide them. They are also the best places to help.

| Part | Today | Missing |
|---|---|---|
| Describe a report, publish it safely | Works: draft, checks, row access, schedule, periods | Tests of report quality with several AI providers |
| Explore by drag-and-drop | Models, calculated fields, medians and percentiles, totals of totals, trend lines, cohorts, parameters, forecasts | Grouping by a calculated total, such as customers by number of orders; moving holidays in forecasts |
| Charts | 49 in reports and dashboards | Explore draws with a second engine and does not have all of them |
| From a report to deeper analysis | Questions beside a report, zoom and hide in a chart | Opening a chart of a report in Explore |
| Report format | Text files, [described with an example](report-structure.md) | A version number and a schema that any tool can check against |
| Adding a source, chart or channel | Possible, by changing several files of the core | One file per addition, against a stable interface |

[Where the architecture is going](architecture.md#where-it-is-going) says how we want to close the last four.

## What we leave to others

- **A data warehouse.** Dixi reads yours. It does not store or transform your raw data.
- **A notebook.** Analysts have good ones. Dixi gives them the data behind a report and takes the result back.
- **An AI model.** Bring the one you trust.
