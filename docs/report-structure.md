# What is inside a report

A report is a small **package of text files**. AI writes it, a person reviews it, Dixi runs it on a schedule. Everything that
decides a number can be read, compared between versions and put back.

```
sales-monthly/
├── spec.json            what the report is: queries, dates, metrics, access
├── queries/
│   ├── trend.sql        one read-only query per group of numbers with the same breakdown
│   └── stores.sql
└── builder/
    └── report.html      the page: free-form HTML, CSS and JavaScript
```

No password or key is ever in a package. A query names a connection by its ID; the credentials stay encrypted in Dixi. A package
has at most 30 files and 1 to 10 queries. Without a page, Dixi shows the data as filterable tables. An app may have no queries:
see [Apps](#apps).

A complete example: [`exec-overview`](../src/integrations/claude-plugin/skills/dixi-build-dashboard/references/exec-overview).

## `spec.json`

```json
{
  "title": "Executive overview",
  "builder": "builder/report.html",
  "period": { "window": "month", "until": "now", "history": true, "compare": "previous_year" },
  "queries": [
    { "label": "trend",  "connection": "warehouse", "file": "queries/trend.sql", "window": "12_months", "time": "month" },
    { "label": "stores", "connection": "warehouse", "file": "queries/stores.sql" }
  ],
  "model": {
    "scope": ["Completed orders only"],
    "columns": {
      "region":  { "label": "Region", "use": "filter" },
      "revenue": { "label": "Revenue", "desc": "Net of returns, before VAT" },
      "orders":  { "label": "Orders" }
    },
    "metrics": [
      { "id": "basket", "name": "Average basket", "formula": "SUM([revenue]) / SUM([orders])",
        "format": "money", "good": "up", "compare": "the same month last year", "desc": "Revenue per order" }
    ],
    "visuals": { "k-basket": { "query": "trend", "metrics": ["basket"] } }
  },
  "rls": { "dimension": "region", "datasets": { "trend": "region", "stores": "region" }, "public": [] }
}
```

| Block | What it says | Needed |
|---|---|---|
| `queries` | Which connection each query reads and which file holds the SQL | Always; `[]` only for an app |
| `builder` | The page | Optional |
| `period` | Which dates one refresh covers, and what it is compared with. SQL uses `{{from}}` and `{{to}}`, so an old period gives the old numbers again | New reports from AI |
| `model` | The data model of the report: the meaning of each column, each metric with its formula, which chart shows which number, and totals that must agree | Recommended |
| `rls` | The column that limits rows per person. Who sees what is set in Dixi, not in the package | When readers see different rows |
| `log` | A few numbers written down at every refresh | Optional |
| `type`, `icon`, `color` | `"type": "app"` for something people use; without it, a report. The icon and the color of an app in the Library | Optional |

## Apps

An app is a package too, with the same draft, review, versions and access. One that needs no data is two files:

```json
{ "title": "Loan calculator", "type": "app", "icon": "calculator", "color": "teal", "queries": [], "builder": "builder/app.html" }
```

- The page is one self-contained HTML file. It runs in the sandbox of a report: no cookies, no storage, no request to Dixi.
- The browser refuses its requests to other addresses, except those an admin allowed in Dixi. A package cannot ask for one in `spec.json`. In the code: `src/app/lib/appnet.ts`.
- Without queries there is nothing to refresh: no schedule, no data age, no **Data** tab. `page`, `model`, `period`, `rls`, `log` and `suggest` are refused.
- With queries it is refreshed like a report.
- The names of the icons and colors are in `src/app/lib/appicons.ts`; the checks are in `src/app/reports/appspec.ts`.
- What a package declares counts when it is published for the first time, or when it differs from the version before. Otherwise what a person chose in Dixi stays.

## Other addresses

Put scripts, styles, fonts and pictures into the page, and take the data from the queries. In a draft, in an app, and in a report that came through MCP,
**Any AI chat** or the `dixi` command, the browser refuses every request to another address, except those an admin allowed in Dixi. The answer to
`create_report` and `propose_change` names the addresses it found in the page. A package whose page
uses WebRTC, a link with `rel="preconnect"` or `rel="dns-prefetch"`, or `speculationrules`, is refused.

## The data model and the catalog

HTML reports do not mean giving up what makes BI reliable. Dixi keeps those parts outside the page, where they can be checked:

- **Data model.** Tables, joins and their keys are read from the SQL. The report's **Data** tab shows them as a diagram, with the
  metrics, the filters and the path from table to query to metric to chart.
- **Catalog.** One definition per metric. Company metrics are certified by an admin, department metrics by their owners. A report
  that shows a certified metric but calculates it differently cannot be published without a written reason.
- **Models for exploring.** Tables described once, with display names, measures, drill paths and row access, for questions the
  report does not answer.
- **Row access.** One table of who sees which rows, for every report. Rows are removed on the server before the page is sent.
- **Data periods.** Each refresh is a dated version, kept up to the number of periods you choose. A reported month can be locked.

## The skills that guide the AI

The [Claude plugin](../src/integrations/claude-plugin) holds two skills. Other assistants get the same package rules from the MCP server
(`get_authoring_guide`), or from a brief to paste into any chat.

| Skill | Teaches the AI |
|---|---|
| `dixi` | To work with reports: list them, read their model and data, answer questions, explain a change, propose an edit |
| `dixi-build-dashboard` | To build a report from a request, a template or a drawn dashboard, step by step |

The second one brings the **report standard**
([`layout-standard.md`](../src/integrations/claude-plugin/skills/dixi-build-dashboard/references/layout-standard.md)):

| Part | For example |
|---|---|
| Content and filters | At most four filters, “All” first, values taken from the data |
| Charts | Which chart for which question; bars start at zero; at most five colors |
| Layout and screens | A 12-column grid for laptop, tablet and phone, without sideways scrolling |
| Numbers and text | One format per kind of number, one type scale |
| Data | Aggregate in SQL; send the parts of a ratio, not the ratio |
| Row access | Which column decides, what stays public |
| Checklist | Read before every submission |

## How a report is checked

**1. While the AI builds.** It asks instead of guessing.

| Tool | Does |
|---|---|
| `list_metrics`, `metric_sql` | Finds the certified definition and its SQL |
| `describe_connection`, `query_connection` | Shows the real tables, columns and totals |
| `plan_refresh` | Measures the date column and returns the questions to ask the person |
| `check_metrics` | Compares the report's numbers with its SQL and with the catalog |

**2. When the package arrives.** Dixi refuses it, with the reason, when a file is not allowed, SQL from an AI is not read-only, a query
or connection is missing, a formula cannot be calculated, or a dataset has no answer to “who may see these rows?”.

**3. Before Publish.** Dixi builds a preview and points out join keys that repeat, duplicate rows, totals that differ between two
charts, metrics that differ from the catalog, new columns that may hold personal data, and access that became wider. A person
decides. AI cannot publish.

**4. After every refresh.** Plain rules, no AI: far fewer rows than usual, a finished month that changed, rows that lost their region.
The report's owner is told; when all is well, nobody is.

These checks find many mistakes, not all. Compare a few numbers with a source you trust before you publish.
