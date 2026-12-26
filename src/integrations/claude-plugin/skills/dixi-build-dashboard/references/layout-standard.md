# Dixi report standard

The rule book for reports Claude builds in Dixi. The page is **declared**, not written: `spec.json` → `page` says which chart shows
which metric, and Dixi draws it with one set of charts. This file is about what stays your job: the questions, the choice of chart,
the comparison, the data. Sections: 1 content · 2 filters · 3 charts · 4 what Dixi does by itself · 5 data · 6 row-level security · 7 checklist.

The worked example is `exec-overview/` next to this file: a real package (`spec.json`, one query) on the sample table
`sample_sales`, plus the dashboard version it was built from (`dashboard.json`).

## 1. Content — what goes on the page

1. **One page answers 3–5 business questions** for one audience. Write them down before choosing charts (a template's
   `questions`). A block that answers none of them goes.
2. **Order:** 3–6 KPI cards → the main trend → breakdowns (by category, region, product…) → the detail table. The header and the
   filters are not blocks.
3. **One block = one question = one metric.** Two metrics in one chart only when they are compared on purpose.
4. **Every number has a comparison and a definition.** Every `kpi` has a `compare`; every metric has a `desc`, a `format`, and `good`
   (`up` or `down`), which decides green or red: for shrinkage, cost or days to deliver a fall is good news.
5. **Domain words keep the company's meaning.** The formula stands behind the ⓘ.
6. **No placeholders**, no sample numbers in a real report.
7. **Titles:** metric + breakdown ("Revenue by region"). Dixi writes this by itself; give a `title` only to say it better, never a
   sentence the numbers might contradict next month.

## 2. Filters

`"filters": ["month", "region"]`: at most 4 columns, in the order period → organisation (region, store) → product → anything else.
Dixi reads the values from the data, shows chips for up to 6 and a list for more, starts with All (or the latest period), hides a
filter with one value, and calculates everything again from the rows. So **the filter column must be in every query** its blocks read;
a block without it says "not filtered by …" in its subtitle.

## 3. Charts — pick by the question

| Question | `chart` | Declare |
|---|---|---|
| How much, and is it better? | `kpi` | `metric`, `compare` |
| Where is it going? (6+ periods) | `line` | `by`: the date; `compare: "previous_year"` adds the year before |
| Which item drives the trend? | `line` + `split` | at most 5 lines, the others become Other |
| What is the total made of, over time? | `stacked` + `split` | a sum, never a ratio |
| What is it made of now? (2–6 parts) | `donut` | a sum, never a ratio |
| Which groups are large? | `hbar`; `bar` for a few short names | `by`, `compare` |
| Who leads? | `rank` | `top`: 5 by itself |
| Are we on target? | `bullet` per item, `gauge` for one number | `compare: "metric:target"` |
| What moved the number? | `waterfall` | `by`, `compare: "previous"` or `"previous_year"` |
| Amount and rate together | `combo` | two metrics; two units stand one above the other |
| Are two metrics related? | `scatter` | two metrics, a third for the size |
| Where in a grid of two dimensions? | `heatmap` | `by`, `split` |
| Steps of a process | `funnel` | `by`, `sort: "data"` when the SQL gives the order |
| The same comparison for each region or team | any of the above + `facet` | the column; up to 12 panels on one scale |
| How is a value spread? | `histogram`; between groups `box`, `violin`, many groups `ridge` | `by`: the group, `split`: the item inside it |
| Three metrics at once, for analysts | `scatter3d`, `surface` | only when asked for: 3D hides points behind others |
| Exact values | `table` | up to 4 columns in `by`, up to 10 metrics |

`compare` — like with like: `previous`, `previous_year` (needs the earlier rows in the query), `query:<label>` (the same columns for
the compared stretch) or `metric:<id>` (a target or last year's number in the same row). `period: "latest"` for the blocks about this
month when the query returns many months. Say which one you used when you hand over.

`layers` — what explains the marks of a line, area, bar, stacked, combo, hbar or scatter: `"average"`, `"median"`, `"trend"`, `"moving_average:3"`,
`{ "value": 500000, "label": "Break-even" }`, `{ "from": 0.2, "to": 0.25, "label": "Target range" }`, `{ "at": "2026-07-01", "until": "2026-08-31", "label": "Summer sale" }`.
Two or three at most. Never invent a level or an event: it comes from the person or from the data.

## 4. What Dixi does by itself

Do not ask for these and do not describe them in `sub`: widths, heights and the order of the grid (12 columns on a laptop, 6 on a tablet,
2 on a phone; every row full and level) · colours (at most 5, the same item keeps its colour in every chart and under every filter, readable
for colour-blind people, light and dark) · number and date format (1.23M on charts, 1,234,567 in tooltips and tables; as many
decimals as it takes that different values differ; a rate moves in points) · axes (bars start at zero; a line may not, and says so) · tooltips
by mouse and finger · the dates in every subtitle · "is not complete" for a running month, which is never compared with a whole one ·
empty states · printing.

With a dashboard version, keep its `w`, `h`, order and titles.

## 5. Data — what the SQL hands the page

- **One query at the finest grain the page needs**, aggregated in SQL: the example has `sales` (month × region × store × category). Every
  block reads the same rows, so filters work everywhere and the numbers agree. A second query only for another grain or another
  source. Never the raw fact table: 2 million rows at most, aim for under 50,000.
- **Keep the columns the page filters and splits by**: aggregate *by* them, not across them.
- **Ratios carry their parts:** return `revenue` and `orders`; the formula divides.
- **Comparisons come from the SQL:** for `previous_year` the query returns the months a year earlier too, at the same grain; 26 months for
  a chart of the last 12, because the running month is compared one month earlier.
- **Dates come from Dixi** (`plan_refresh`, `get_authoring_guide`): `col >= '{{from}}' AND col < '{{to}}'` — `_date` for
  DATE columns, `_utc` for columns with a time zone — so refreshing an old period gives that period's numbers. The compared
  stretch is `{{prev_from}}` → `{{prev_to}}`: it stops at the same point, never half a month against a whole one.
- Give each query `"time"` (the date column of its result). Rows grouped by month also return `MAX(date) AS data_until`,
  or Dixi cannot tell a complete month from a running one when the source is late.
- Stable codes and names: one spelling of a region / store / category across every query (join to the same dimension
  table), so filters and colours match.

## 6. Row-level security (RLS) — when each viewer must see only their rows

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

**Page:** nothing to do. Filters list only the values the viewer received (one value: no filter), and every total is calculated from
those rows. Say "share of your regions", not "share of the company", unless the total is a `public` dataset. Dixi adds a small
"Your data: …" label for people who see part of the rows.

**Limits to tell the person:** reports uploaded as finished HTML cannot have RLS; RLS protects rows, not columns
(sensitive columns such as salary or cost go in a separate report); before sharing, the Owner checks with Access →
View as → "Open as them". Share links of an RLS report must pick a scope; Telegram sends a link, not the file.

## 7. Check before you send (create_report / propose_change)

- [ ] Every block of the dashboard version is there, same order, same title; charts without a metric were asked about.
- [ ] Dates agreed with the person through `plan_refresh`; `period` in spec.json.
- [ ] 3–6 `kpi`, each with a `compare`; every metric has `desc`, `format` and `good`.
- [ ] Filter columns are in every query they should touch.
- [ ] Blocks about one period have `compare: "previous…"` or `period: "latest"`; the preview names the dates you expect.
- [ ] No `builder`, no `model.visuals`, no `w` / `h` without a dashboard version.
- [ ] A few numbers of the preview match `query_connection` totals.
- [ ] RLS (only when asked): every query in `datasets` or `public`, no company totals in a scoped query, rules explained to the owner.
