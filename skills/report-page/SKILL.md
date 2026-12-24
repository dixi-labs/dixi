---
name: report-page
description: Build the page of a data report so that it shows its numbers honestly - which chart answers which question, comparisons, titles, axes, rounding, unfinished periods, definitions, phone screens - as one self-contained HTML file. Use when building or improving an HTML report, dashboard or KPI page, choosing charts for one, or preparing a report to be sent to other people. Best after report-numbers, before report-check.
license: MIT
---

# Build a page that does not mislead

Start only when the numbers are agreed and calculated (skill `report-numbers`; at the least, each number has a one-sentence definition, a
period and a query). Result: one HTML file, no outside scripts, fonts or images, that opens without a network.

## 1. Order
Headline with the period → 3 to 6 key figures → the main trend → breakdowns → the detail table → definitions. One block, one question.
Whatever answers none of the reader's questions goes.

## 2. Which chart
| Question | Chart |
|---|---|
| How much, and is it better? | a key figure with its comparison |
| Where is it going? (6 periods or more) | line; last year as a thin second line |
| Which groups are large? | horizontal bars, sorted; more than about 10: the rest as “Other” |
| What is it made of? (2 to 6 parts) | one stacked bar or a donut; only for sums, never for rates |
| Are we on target? | bar with a target mark |
| What moved the number? | waterfall; the steps add up to the difference |
| Two numbers with different units | two charts, one above the other; never two axes in one |
| Exact values | table, numbers aligned right |

## 3. Honest by construction
- **Every number has a comparison** (last period, last year, target) and says which. Two percentages are compared in **points**: 3.1% after
  3.5% is −0.4 pts, not −11%.
- **Colour means good or bad, not up or down**: falling costs are green. Never colour alone; add ▲ ▼ or a sign.
- **Bars start at zero.** A line need not; then the axis shows it.
- **Titles name the number and the breakdown** (“Net revenue by region”). A sentence such as “North drives growth” is wrong after the next refresh,
  unless it is written from the data each time.
- **An unfinished period looks unfinished**: a dashed line or lighter bar, “until 18 Dec”, and no comparison with a whole one.
- **Gaps stay gaps.** Do not draw through missing days, and do not write 0 for “no data”.
- **Parts add up to the total shown.** If “Unknown” or “Other” exists, show it. Shares that round to 99% or 101% get a note.
- **Rounding:** short on cards (1.23M), exact in tables and tooltips. Different values never look equal.
- **Cause and effect:** say what the data shows, not why it happened, unless somebody checked the reason.

## 4. Calculate, do not type
Put the rows of the result into the page and calculate from them, with one function per metric that does exactly what its `formula` in `spec.json` says:
add up first, divide last. Cards, charts and the table all call it, so they cannot disagree. No number typed into the HTML by hand, and no total copied
from the chat. A page without scripts is fine when a program writes the numbers into it from the results.

Text from the data is escaped before it goes into HTML (`<`, `&`, `"`).

## 5. What the page must say itself
A page is forwarded without the chat it came from. On the page, in small type:
- the period, **how far the data goes** and when it was read;
- a definition for each number (behind an ⓘ or at the end);
- the source, and what is left out;
- **assumptions nobody confirmed yet**, in a visible place;
- the unit and currency.

## 6. Readable everywhere
At 390 px wide nothing scrolls sideways except a wide table in its own box; key figures two in a row; no text under 12 px. Light and dark, contrast 4.5 : 1.
Tooltips work by touch as well. It prints without cutting a block in two.

## 7. Before it goes to anybody
- **The file holds all its data.** Hiding rows with a filter protects nothing: anybody can read the source of the page. For people who may see only
  their region, make one file per region from rows that were filtered *before* the page was made. No names, salaries or other personal data that the reader does not need.
- List every number the page shows in `figures.json` (format: `references/files.md`): cards and their changes, the first and last point and the highest of a chart, the total and a few lines of the table.
- Run the skill `report-check`. Then open the page and look at it, wide and narrow. No browser at hand? Say that nobody has looked at the page yet.
