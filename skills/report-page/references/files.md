# The files of a report

```
my-report/
├── spec.json            what the numbers mean
├── queries/sales.sql    one SELECT per file
├── results/sales.csv    exactly what the query returned (header line, dates as YYYY-MM-DD, plain numbers: 1234.5)
├── figures.json         what the page shows, and control totals from the source
└── report.html          the page
```
From CSV or Excel files: keep the script that made `results/` in `queries/` too (`run.py`). If it runs SQL over them (SQLite, DuckDB), keep each query in its own `.sql` file: the check reads those.

## spec.json
```json
{
  "title": "Monthly sales",
  "queries": [ { "label": "sales", "file": "queries/sales.sql", "time": "month" } ],
  "model": {
    "scope": ["Completed orders only", "Before tax"],
    "columns": {
      "region":    { "label": "Region", "desc": "Sales region of the store", "use": "filter" },
      "month":     { "label": "Month", "use": "breakdown" },
      "revenue":   { "label": "Net revenue", "desc": "After refunds, before tax" },
      "customers": { "label": "Customers", "notAcross": ["month", "store"] }
    },
    "metrics": [
      { "id": "revenue", "name": "Net revenue", "formula": "SUM([revenue])", "format": "money", "good": "up",
        "compare": "same month last year", "desc": "Completed orders minus refunds, before tax, by order date" },
      { "id": "basket", "name": "Average basket", "formula": "SUM([revenue]) / SUM([orders])", "format": "money", "good": "up",
        "desc": "Net revenue per completed order" }
    ],
    "datasets": { "sales": { "grain": ["month", "store"] } },
    "reconcile": [ { "metric": "revenue", "datasets": ["sales", "products"], "where": { "month": "@latest" }, "tolerance": 0.5 } ]
  }
}
```
- `time`: the date column of the result. `grain`: the columns that make a row unique.
- `use`: `filter` or `breakdown`, for the columns people group by.
- `formula`: `SUM AVG MIN MAX COUNT COUNTD ABS ROUND`, `+ - * /`, brackets. `[column]` belongs inside a function; `[revenue]` on its own is another metric.
- `format`: `number`, `money` or `pct`. A percentage is a fraction: 0.123 is shown as 12.3%. No `* 100` in the formula.
- `good`: `up` or `down`. For costs, returns or delivery days a fall is good news.
- `reconcile`: queries that must give the same total; `tolerance` in percent; `@latest` is the last value of that column.

The format is a part of the report format of [Dixi](https://github.com/dixi-labs/dixi). You do not need Dixi to use it.

## figures.json
```json
{
  "figures": [
    { "where": "Card: Net revenue", "shows": "$1.23M", "metric": "revenue", "query": "sales", "filter": { "month": "2026-11-01" },
      "compare": { "filter": { "month": "2025-11-01" }, "shows": "+4.2%" } },
    { "where": "Card: Return rate", "shows": "3.1%", "metric": "return_rate", "query": "sales", "filter": { "month": "2026-11-01" },
      "compare": { "filter": { "month": "2025-11-01" }, "as": "points", "shows": "-0.4 pts" } }
  ],
  "controls": [
    { "metric": "revenue", "query": "sales", "filter": { "month": "2026-11-01" }, "value": 1231877.4, "tolerance": 0.1,
      "from": "SELECT SUM(net_amount) FROM order_lines WHERE status = 'completed' AND order_date >= '2026-11-01' AND order_date < '2026-12-01'" }
  ]
}
```
- `shows`: copied from the page, character by character. `filter`: a value, a list, `"@latest"`, or `{ "from": "2026-01-01", "to": "2026-12-01" }` (to is not included).
- `compare.as`: `pct` (without it), `points` for two percentages, `value` for a difference. `compare.filter` replaces the same columns of `filter`. Two comparisons on one card: `"compare": [ {…}, {…} ]`.
- Numbers written 1.234,5? Add `"decimal": ","` at the top level.
- `controls`: `metric` is the id of a metric in `spec.json`. `value` never comes from `results/`; `from` says where it does come from. The script does not run
  `from`: you do, and you write down what it gave.
- When a program writes the page, take `shows` out of the finished HTML, not from the variable that was meant to be written there.
