# Dixi report standard

The one rule book for every report page Claude writes for Dixi — new reports (`create_report`) and changes
(`propose_change`). Sections: 1 content · 2 filters · 3 charts · 4 layout · 5 number and date format · 6 text ·
7 sizes · 8 every screen · 9 data · 10 row-level security · 11 checklist.

The worked example is `exec-overview/` next to this file: a real package (`spec.json`, `queries/*.sql`,
`builder/report.html`) on the sample table `sample_sales`, plus the dashboard version it was built from
(`dashboard.json`). **Start from `exec-overview/builder/report.html`:** keep its skeleton (CSS variables, type
scale, layout engine `fit()`, helpers, tooltip, redraw loop) and replace `LAYOUT`, the model and the renderers.
When this file and the example disagree, this file wins — fix the example.

## 1. Content — what goes on the page

1. **One page answers 3–5 business questions** for one audience. Write them down before choosing charts
   (a template's `questions`). A block that answers none of them goes.
2. **Reading order is fixed:** header (title, company, period, what it is compared with) → filters → 3–6 KPI cards →
   the main trend → breakdowns (by category, region, product…) → the detail table. Top to bottom = summary to detail.
3. **One block = one question = one metric.** No titles like "Sales | Profit · Orders". Two measures in one chart only
   when they are compared on purpose (this year vs last year, actual vs target).
4. **Every number has a comparison and a definition.**
   - KPI cards: value, change vs a stated reference ("▲ 6.2% vs Dec 2025"), a 12-period sparkline.
   - **Like with like:** a month with a month, a week with a week, under the same filters, and the card names both
     ("Sep 2023 vs Aug 2023"). Never a total of several months against one month. When the page shows several periods
     ("All"), the card keeps the total and its comparison line is the latest complete period against the one before it
     (so the value and its comparison read different rows: never `total − previous month`);
     when one period is chosen, that one against the one before it. No earlier period → "—", no arrow.
   - Colour by whether the move is good: green good, red bad. For "lower is better" metrics (cost, shrinkage
     rate, days to deliver) a fall is green.
   - Each card's ⓘ shows the definition in words: `SUM(revenue) / SUM(orders)`, filter, period.
5. **Domain words keep the company's meaning** and their formula sits in the ⓘ (Shrinkage rate = shrinkage / revenue).
6. **No placeholders.** No "Suggested visual", no lorem ipsum, no sample numbers in a real report.

## 2. Filters

1. **Where:** one row directly under the header (or chips inside the header when there are only 1–2). Never inside a
   chart card, never at the bottom.
2. **How many:** at most 4. Order: period → organisation (region, store) → product (category, brand) → anything else.
3. **Which control:**

   | Values | Control |
   |---|---|
   | 2–6 | chips (toggle buttons, `aria-pressed`) |
   | 7–30 | a select with "All" first |
   | more than 30 | a select with a search box |
   | a date range | two month selects or preset chips (This month · Last 3 months · YTD) — the range the report covers comes from `period` in `spec.json`, not from a page filter; the control never offers a date outside the embedded range |

4. **Default is "All"** (or the latest period). Values are read from the data, sorted, never typed into the page.
   A filter with only one value in the data is hidden.
5. **Say what is filtered.** The header subtitle shows active filters ("North · Beverages"). A block the filter does
   not change says so in its subtitle ("all regions"). A "Reset" chip appears once anything is filtered.
6. **Filters recompute from rows.** Every KPI, chart and table the filter touches is recomputed in the page from the
   embedded rows, so the filter column must be in every dataset it touches (§9). Never ship totals computed in
   SQL for a filtered view.
7. **Phone:** filters 2 per line, each at least 32 px high; a select takes the full line.

## 3. Charts

1. **Pick the chart by the data** (`search_charts` gives the full catalogue):

   | Data | Chart |
   |---|---|
   | one value with its change | KPI card + sparkline |
   | trend over 6+ periods | line (area only for a single series) |
   | this year vs last year | line + grey dashed line |
   | parts of a whole, 2–6 parts | donut with the total in the centre |
   | more than 6 categories or long names | horizontal bars, sorted descending |
   | ranking | ranked bars, top 5–10, then "Other" |
   | actual vs target / vs last year | bullet bars with a marker |
   | two measures per item | scatter (only when the relation is the question) |
   | exact values to look up | table |

   No 3-D, no pie with more than 6 parts, no dual axes unless both series are compared on purpose, no gauges.
2. **Series and colour:** at most 5 coloured series (`--c1`…`--c5`, in that order); more → top 4 + "Other" in grey.
   The same item keeps the same colour in every chart of the page. Last year / previous period = `--ly` grey dashed.
   Target = a thin `--accent` line or marker. Good / bad = `--good` / `--bad`, never the only signal (always ▲ ▼ and a
   number too).
3. **Axes:** bars start at zero. Lines start at zero by default, or at a rounded minimum when the shape is the point or
   the values sit so close together that the lines would lie flat — say which in the subtitle. Horizontal gridlines only, 3–5 ticks with round values. No chart borders, no axis titles
   when the subtitle already says the unit.
4. **Labels:** prefer direct labels (value at the end of a bar, name at the end of a line) over a legend. A legend
   only with 2+ series, above the plot, left-aligned. Bars sorted descending unless the axis is time or an ordered
   scale.
5. **Tooltips** on every mark: the item, the exact value, the comparison, on hover and on tap (§8).
6. **Honest empties:** a chart with no rows shows "No data for this period" in the card, not an empty axis.

## 4. Layout — the 12-column grid

The dashboard version gives each block `w` (1–12 columns) and `h` (px) **for a laptop**. The page must:

- keep the **same order** as the version;
- fill **every row to exactly 12 columns** — no holes, no ragged right edge;
- keep **every block in a row at the same height** — rows stay level;
- put **filters in one row** under the header, **KPI cards in one row** of 3–6 (8 cards at most in all — more belongs
  in a table);
- use one card per block (§7 for spacing).

Typical rows on a laptop: header 12 · filters 12 · KPI 3+3+3+3 (or 4+4+4) · trend 8 + donut 4 · two breakdowns 6+6 ·
table 12. `check()` in Dixi's `builder/layout.js` enforces the grid rules on every built-in template.

## 5. Number and date format

One locale per report, set once at the top of the page (`var LOCALE = 'en-US'` unless the person asks for another,
e.g. `vi-VN`), one currency per page. Use `Intl.NumberFormat` / `toLocaleString` with that locale everywhere.

| What | On charts and KPI cards | In tooltips and tables |
|---|---|---|
| Money | compact, 3 significant digits: $1.23M · $31.6K · $812 | exact with separators: $1,234,567 |
| Count | 31.6K · 1.2M | 31,604 |
| Percent / share / rate | one decimal: 12.3% (small rates: see below) | same decimals as the chart |
| Change of an amount | ▲ 6.2% / ▼ 3.0% (sign and arrow) | same |
| Change of a rate | ▲ 0.4 pt (percentage points, never %) | same |
| Month | axis "Dec" ("Dec 2026" when the axis crosses a year), header "December 2026" — never "1 Dec" for monthly data | "Dec 2026" |
| Day | axis "12 Dec" | "12 Dec 2026" — never 12/01 (ambiguous) |
| Missing / no comparison | "—" and "no comparison" — never 0 | "—" |
| Negative | minus sign: −1.2M | −1,234,567 |

- **Values that differ must not print the same.** When one decimal hides the differences (three carriers at 0.2%), add
  decimals (0.233% · 0.231% · 0.229%) or change the base (23.3 per 10,000 orders) — on the card, the axis, the labels
  and the table alike. A change never prints as "▲ 0.0".
- Same unit and same decimals across a row of cards of the same measure and down a table column.
- Numbers right-aligned in tables, `font-variant-numeric: tabular-nums` everywhere numbers stand in a column.
- The unit goes in the title or subtitle ("Revenue, USD"), not after every value, when the whole block shares it.

## 6. Text

**Type scale — use only these sizes** (system font stack, no web fonts):

| px | Weight | Used for |
|---|---|---|
| 28 | 700 | KPI value (22 in a card under 200 px wide) |
| 20 | 750 | page title (18 on a phone) |
| 16 | 400 | ⓘ icon, donut centre total in a small ring |
| 14 | 650 | card title; base body size |
| 13 | 400 | subtitles, header subtitle, chips, table cells, bar-list labels, tooltips, empty states |
| 12 | 400–650 | axis labels, legends, table header, KPI change line, footnote |

Nothing under 12 px on any screen — on a phone too. Line height 1.35 for titles, 1.45 for body.

**Colour of text:** `--t1` main text, `--t2` subtitles and labels, `--t3` hints and footnotes, `--ink` titles and KPI
values. All pairs readable in light and dark (WCAG AA).

**Wording:**
- Sentence case everywhere ("Revenue by region", not "REVENUE BY REGION" or "Revenue By Region").
- Title = metric + breakdown ("Revenue by region"); subtitle = period + comparison ("December 2026 · vs last year").
  Never a bare "Chart 3"; never a sentence the numbers might contradict next month.
- One language per page — the audience's. Domain words stay as the company uses them; an abbreviation is spelled
  out in its ⓘ once.
- Long names are cut with "…" and shown whole in the tooltip.

## 7. Sizes and spacing

| Item | Laptop | Tablet | Phone (< 640 px) |
|---|---|---|---|
| Page padding / max width | 16 px / 1440 px | 16 px | 10 px |
| Gap between cards | 12 px | 12 px | 10 px |
| Card padding / radius | 12 × 14 px / 12 px | same | 10 × 12 px / 12 px |
| Header | 64–88 px | grows with text | grows with text |
| Filter row | 48 px min | 48 px min | 2 per line |
| KPI card | 110–130 px | same | same, 2 per line |
| Line / bar chart | the version's `h`, 240–440 px | 240–440 px | 240–400 px |
| Donut | 220–360 px | 220–360 px | 240–320 px |
| Table | 320 px min, scrolls inside on laptop | same | all rows, no inner scroll |
| Touch target (chip, ⓘ, button) | 28 px | 32 px | 32 px |

## 8. Every screen — laptop, tablet, phone

The report is opened on a laptop, on a tablet in a meeting, and on a phone in a store. **Breakpoints go by the width
the report really has**, not by the device (it may sit inside Dixi's frame, or in a split window):

| Width of the page | Name | Columns | What happens |
|---|---|---|---|
| ≥ 1100 px | laptop | 12 | The layout exactly as drawn |
| 640–1099 px | tablet | 6 | Blocks drawn at w ≥ 6 take the full width; others keep ≥ 3 of 6 columns (≈ 320 px). Equal blocks spread evenly: 4 KPI cards → 2 + 2, 6 → 3 + 3, three charts of 4 → 2 + 1 (the last stretches) |
| < 640 px | phone | 2 | Charts take the full width; KPI cards and filters 2 per line |

Use **`fit(blocks, width)` copied verbatim from the reference page** — do not invent other breakpoints. Run it on
every width change (`ResizeObserver` on the grid), then redraw the charts.

1. **Draw at the real pixel size.** Each renderer gets the card body's `clientWidth`/`clientHeight` and draws an SVG
   of exactly that size. Never scale one big SVG with `viewBox` + `width:100%`: the text shrinks to 6 px on a phone.
2. **Redraw on resize, once per frame:** `ResizeObserver` → reflow the grid → `requestAnimationFrame(drawAll)`.
   Compare the width with the last one so a height change does not loop.
3. **Adapt inside the chart, by its own width** (CSS container queries on `.card`, or `w` in the renderer):
   axis labels thin out so they never touch (`every = ceil(n × labelWidth / plotWidth)`); fewer gridlines when the
   chart is short; donut legend beside the ring when the card is ≥ 360 px wide, else below; KPI value 28 → 22 px under
   200 px; bar lists share one label column (`display:grid` on the list, `display:contents` on each row).
4. **Tables:** sticky header and first column; right-aligned numbers; sortable by clicking a header; columns marked
   secondary (`.p2`) are hidden when the card is under 560 px; the wrapper scrolls sideways if it must.
5. **Touch:** every tooltip opens on hover with a mouse **and on tap** with a finger; a tap elsewhere or a scroll
   closes it. Nothing depends on hover alone. Tooltips flip to stay on screen.
6. **No horizontal page scroll** at 360, 390, 768, 820, 1024, 1366 px: `document.documentElement.scrollWidth ===
   innerWidth`.
7. **Light and dark** from `prefers-color-scheme`, every colour a CSS variable (the reference's set): brand `#16123F`
   (ink), `#4C3FE0` (brand), `#FF6A3D` (accent).
8. **States:** loading (`aria-busy`), "No data for this period", "No data in your scope" (§10), "Could not draw this
   chart" — one broken chart never blanks the page (try/catch per renderer).
9. **Self-contained:** no external scripts, fonts, CSS or images. The page runs sandboxed.

## 9. Data — what the SQL hands the page

- **One query per group of visuals that share a grain**, aggregated in SQL: the reference has `trend` (month × region,
  24 months = 72 rows), `mix` (report month and a year earlier × region × category, ≤ 18 rows) and `stores`
  (one row per store). Never ship the raw fact table to the page. A query is capped at 2 million rows; aim for
  under 50,000 rows in all.
- **Keep the columns the page filters and splits by** (§2.6, §10): aggregate *by* them, not across them. Totals,
  shares and ranks are summed in the page from the filtered rows.
- **Ratios carry their parts:** ship `revenue` and `orders`, compute average order value in the page — an average of
  averages is wrong as soon as a filter applies.
- **Comparisons come from the SQL, not from guessing in JavaScript:** fetch the year-earlier month in the same query,
  at the same grain.
- **Dates come from Dixi** (`plan_refresh`, `get_authoring_guide`): `col >= '{{from}}' AND col < '{{to}}'` — `_date` for
  DATE columns, `_utc` for columns with a time zone — so refreshing an old period gives that period's numbers. The compared
  stretch is `{{prev_from}}` → `{{prev_to}}`: it stops at the same point, never half a month against a whole one.
- **The header shows the line Dixi writes:** `<span data-dixi="period"></span>` → «Data 01/12/2026 → 19/12/2026 10:00 · so
  far · read 19/12/2026 10:02». A header drawn by script uses `DIXI_PERIOD.text`. Never `new Date()`, never typed dates.
- Give each query `"time"` (the date column of its result). Rows grouped by month also return `MAX(date) AS data_until`,
  or the page can only say which month the data reaches.
- Stable codes and names: one spelling of a region / store / category across every query (join to the same dimension
  table), so filters and colours match.

## 10. Row-level security (RLS) — when each viewer must see only their rows

Use it when the person asks for things like "each region manager sees only their region", "store managers see only
their store", "partners see only their own data". Filtering in the page protects nothing (the data is inside the file),
so Dixi builds once and serves each viewer a file that contains only their rows.

**Ask the person, before writing the package:**
1. **The scope dimension(s)** — the column that decides access (region, store, department, partner). Usually one; up to
   four when the person needs several limits at once, such as region and category (see below).
2. **Who sees what.** Rules are set by the report Owner in Dixi after activation (report → Sharing → Row-level
   security: person or group → values, `*` = all). You cannot set them. Admins and the Owner always see everything; a
   viewer with no rule sees **zero rows**.
3. **What everyone may see in full** — company totals, targets, a calendar. Only datasets listed as `public` are
   shown unfiltered; say which ones and why.

**Data shape:**
- Every query either **has the scope column on every row** (aggregate by it), or reaches it through another dataset
  with `via` (one level, each key belongs to exactly one value — a store in two regions fails the build), or is
  declared `public`.
- **No company-wide totals computed in SQL** unless the dataset is `public` on purpose: a "total revenue" row would
  show the whole company to a viewer who may see only the North. KPI totals, shares and ranks are summed in the page
  from the rows the viewer received.
- Comparisons (last year, target) at the same scope grain, so each viewer's comparison is theirs.
- Scope values are stable codes with one spelling across datasets.

**spec.json:**

```json
"rls": {
  "dimension": "region",
  "datasets": { "trend": "region", "mix": "region", "stores": "region",
                "sales_lines": { "via": "stores", "key": "store_code" } },
  "public": ["targets_company"]
}
```

Every dataset (query `label`) must be in `datasets` or `public`, or the package is refused / the build fails — Dixi
never guesses.

**Two or more limits at once** (a person sees region North **and** category Fresh): list the dimensions, and give every
dataset a column for each. `false` = the dataset has no such column and is not limited by it: tell the person, because
everybody who passes the other limits then sees those rows.

```json
"rls": {
  "dimensions": ["region", "category"],
  "datasets": { "sales":   { "region": "region", "category": "category" },
                "targets": { "region": "region", "category": false } },
  "public": []
}
```

Limit by the lowest level only: with `store`, people who are given a region still see all its stores, when an admin has
said in Data scopes which store belongs to which region. Do not list both `store` and `region`.

**Page:**
- Never hard-code scope values; read them from the data. A viewer with one value gets no scope filter.
- "Share of company" only from a `public` total. Otherwise say "share of your regions".
- Show "No data in your scope — ask the report owner" when every dataset is empty. Dixi itself adds a small "Your data: …"
  label at the bottom left for people who see part of the rows: keep that corner free of controls.

**Limits to tell the person:** reports uploaded as finished HTML cannot have RLS; RLS protects rows, not columns
(sensitive columns such as salary or cost go in a separate report); before sharing, the Owner checks with Access →
View as → "Open as them". Share links of an RLS report must pick a scope; Telegram sends a link, not the file.

## 11. Check before you send (create_report / propose_change)

- [ ] Every block of the version is on the page, same order, same title; charts without a metric were asked about.
- [ ] Dates agreed with the person through `plan_refresh`; `period` in spec.json; `data-dixi="period"` in the header; no `new Date()`.
- [ ] Filters: ≤ 4, under the header, "All" by default, values from the data, every block they touch recomputes.
- [ ] Charts match §3; at most 5 colours; bars start at zero; tooltips on hover and tap.
- [ ] Comparisons are like with like and named (a month vs a month), with "All" and with one period chosen.
- [ ] No two different values print the same; no line chart lies flat because of its axis.
- [ ] Each number has a comparison, a definition in ⓘ, the format of §5 and the same decimals as its row.
- [ ] Only the sizes of §6 (nothing under 12 px); spacing of §7.
- [ ] Rows fill 12 columns at one height on a laptop.
- [ ] At 1366, 820 and 390 px: no horizontal scroll, no overlapping labels, KPI cards 4 / 2+2 / 2+2, table readable.
- [ ] Dark mode readable. No console errors. No external requests.
- [ ] RLS asked for → scope dimension, `public` list and `rls` block agreed; no company totals in scoped datasets.
- [ ] After the preview is built: `get_build_status` ready, then a few numbers checked with
      `query_report_data` (`preview: true`) against a total you can explain.
