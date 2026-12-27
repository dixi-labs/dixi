# Check metrics against closed books

Give a metric a few numbers that you know are right. Dixi calculates them again every night and tells you when one no longer matches.

**For** the people who certify metrics: an admin, or an owner of the department. **You need** a [metric in the Catalog](metrics-catalog.md), and figures from closed
books. You must be able to see every row of the models the metric uses.

A certified definition can stay the same while its number changes: someone edits the model, or the source loads a month again. This check finds it.

![Net revenue with three reference figures: November of both years match, October is 1.8% lower](img/metric-figures.png)

## Add a figure

Open the metric in **Catalog → Metrics → Reference figures → Add figure**:

- **Period:** a closed month, quarter or year, or any two days, e.g. for a 4-4-5 calendar. If the model has no date field, select **Value of a field**.
- **Scope** (optional): up to two conditions, e.g. Region is North. A total can match while two regions are wrong.
- **Figure:** the number as it stands in your closing file, with a point for decimals. Dixi shows its own number after you save, not before.
- **Allowed difference:** 0.1 % unless you change it. For a figure of 0, enter an amount.
- **Where it comes from:** required, e.g. “Finance closing file, Nov 2026”.

A good start is three figures: a recent month, the same month last year, and one region.

## When Dixi checks

Every night at 06:00 (an admin can change the time; choose one after the nightly load of your source), and right after someone
changes the model or certifies a new version. A first difference at night is checked again after 30 minutes.

## Read the result

| Status | What it means | What to do |
|---|---|---|
| **Matches** | The number is within the allowed difference | Nothing |
| **Does not match** | The Catalog and **Health** say how far off it is and what changed since the last match. The metric stays certified, nothing is blocked, and readers are not told | Correct the model or the formula, or **Replace** or **Remove** the figure with a reason |
| **No data** | The source has no rows for this period (any more) | Ask whoever runs the source, or choose a later period |
| **Not checked** | The source did not answer. Health lists it after two nights | Test the connection |

## Good to know

- People who see part of the rows see only whether a figure matches. AI assistants read the status, never the figure.
- Metrics defined as a SQL expression cannot be checked this way.
- Matching figures do not prove that a metric is right in every region and period. Add one figure for a single region.

## Next

- Tell the AI why a month is special: [handbook.md](handbook.md)
- Where the messages appear: [Health](maintain-dixi.md#read-the-health-page)
