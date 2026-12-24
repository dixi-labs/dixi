---
name: report-check
description: Check the numbers of a report before anybody relies on it - recalculates every figure on the page from the data, compares totals with the source, and finds duplicate rows, missing dates, unfinished periods, averages of averages and distinct counts added up. Use after building or changing a report, dashboard or KPI page, when somebody asks "are these numbers right?", when two reports disagree, or to review a report made by another person or AI.
compatibility: The script needs Python 3.8 or later and nothing else. Without Python, follow references/by-hand.md.
license: MIT
---

# Check a report

You are now the reviewer, not the author. Try to find the mistake; do not look for a reason why it is right.

## 1. Collect
The folder described in `references/files.md`: `spec.json`, `queries/`, `results/`, `figures.json`, `report.html`.

A report made by somebody else has none of these. Then build them from the outside: write its definitions as the report states them, copy the numbers it shows into
`figures.json`, and get the rows from the source with **your own** query. What the report does not say (which period? which orders?) is already a finding.

`figures.json` holds every number people will quote. Copy `shows` from the finished page, not from your code. `controls` holds one or two totals taken from
the source by another way than the report's query.

## 2. Calculate again
```
python scripts/check_report.py <report folder>
```
It lists problems (fix them), things to look at (right, or explained on the page) and what matched. Correct **the query or the page**, run the
query again, save the result, and repeat until no problem is left. Never change `shows`, a control total or a tolerance to make it pass.
If the script itself is wrong about something, say so to the person and show why.

An example that passes: `assets/example/`.

No Python? `references/by-hand.md` has the same checks as queries.

## 3. What no script sees
- **Is it the right definition?** Read each one aloud to the person, with its number. “Net revenue in November was $1.23M: completed orders, minus refunds, before tax.”
- **Is the size plausible?** Against last period, against what people know: orders per shop per day, revenue per customer.
- **Pick one line of the table** and follow it back to the single records in the source.
- **Look at the page** at full width and at 390 px: cut-off numbers, wrong labels, a legend that does not match, an axis that starts above zero under bars.
- Use the filters: do the parts still add up to the total?
- **Read the source of the page**: is there anything in it that the reader must not see?

## 4. Hand over
Short, and honest about what is open. Copy the numbers in your message from the finished page too: retyped numbers are the ones that go wrong.

> **Checked:** 14 numbers recalculated from the data; net revenue for November matches the accounts ($1,231,877).
> **Assumed, please confirm:** cancelled orders are left out (312 orders, 4% of the value).
> **To know:** two shops have no data for 3–5 November.
> **Not checked:** the targets; they came from your file.

Do not write “verified” or “accurate” without saying against what. A check that could not be done is named, not left out.
