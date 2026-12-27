# Find trends and unusual values

Let Dixi tell you whether a number really changed, where it is going, and which stores or days deserve a second look.

**For** people who build charts in [Explore](explore-data.md). You do not need to know statistics: each part says how to read the result. **You need** a chart over
time, or a model with a date.

## Which check when

| Question | Use |
|---|---|
| Anything unusual in this model today? | [Worth a look](#worth-a-look) |
| Does one line move more than it usually does? | [Control limits](#control-limits) |
| Does a number rise or fall over time, and how sure is that? | [Trend line](#trend-line) |
| Where will this number be in the next months? | [Forecast](#forecast) |
| Do two numbers move together, such as discount and revenue per store? | **Trend line** on a scatter plot |
| Which stores have an unusual rate, given their size? | [Funnel plot](#funnel-plot) |
| Tell me when a number crosses a limit | [Alerts](schedule-a-report.md#alerts) on the report |
| Is something wrong with the data of a report after a refresh? | [Check figures](metrics-catalog.md#5-automatic-checks) on the report |
| Does this metric agree with the closed books? | [Reference figures](reference-figures.md) in the Catalog |
| Does a rebuilt report show the numbers of the old one? | [Compare with the old report](move-a-report.md) on the report |

## Worth a look

An empty view of a model lists up to 6 points that fall outside their own usual range: a day without rows, a day or a week far from the
ones before, or a value (such as a store) whose share of the last complete month changed, stopped or is new. **Open** draws the point in its
history. **Explain…** also shows which fields moved.

- A day is compared with the same weekday of the 8 weeks before, a week with the 12 weeks before, and a share with the 12 months before.
  The last day of the data is left out, because it may still be filling up. In a season the last week can be listed although it is expected.
- It is arithmetic, not AI, and says nothing about the cause. Holidays that move between years are not taken into account.
- It needs a date field and at least 28 days of data. Up to 2 measures that add up and 3 text fields with at most 60 values are checked.
- It sends up to 5 queries per model every 4 hours, shared by people who see the same rows. The model owner can turn it off:
  **Models → the model → Restrictions → Worth a look**.

## Trend line

Double-click **Trend line** under **Analytics**, or drag it onto a line, columns or a scatter plot. Below the chart Dixi
writes what the line says, for example *Trend: +$1.1K per month. 95% confidence range: +$1.0K to +$1.3K. R² 0.90, p < 0.001, 35 points.*

![Revenue by month with a trend line, its 95% band and the sentence below the chart](img/explore-trend.png)

Click **Trend ▾** next to the title for the options:

- **Straight line:** the same amount in every period (least squares). **Constant growth, in %:** the same percentage in every period, fitted on a
  logarithmic scale. All values must be above 0.
- **95% confidence band:** where the line itself can lie. It is not a range for single points and not a forecast.
- **One line for each color:** with several colors, each has a line of its own; without it, there is one line through all of them.

How to read it:

- **95% confidence range** of the slope. If it includes 0, the points show no clear direction, however steep the line looks.
- **R²** is the part of the movement the line explains, from 0 to 1. **p** is how often points without any trend would give a slope this steep.
- **Correlation** (scatter plot) runs from -1 to 1. Two numbers that move together do not prove that one causes the other: both can follow
  the size of the store, or the season.
- *Neighboring points move together* means that the points do not vary independently, as with a season. The real range is then wider than the one shown.
- Periods that are not over yet, or that a date filter cuts, are drawn but not used in the calculation. Dixi says how many.
- Months are placed by their real position in time, so a month without data does not bend the line.
- A trend line needs at least 3 points that follow each other: a date, a number, or a field with an order in the model. Otherwise Dixi says why not.

## Forecast

Double-click **Forecast** under **Analytics**, or drag it onto a line or columns by date. Dixi continues the line with dashes, draws the range the
values can lie in, and writes below the chart what to expect and how good the method was, for example *Forecast for Dec 2026 to May 2027, in total: $287.4K
(80% range: $230.3K to $344.4K). Tested on the last 11 periods, it was off by 8.7% on average. Repeating the year before would have been off by 32%.*

![Revenue by month with a forecast of six months and its 80% range](img/explore-forecast.png)

- **Forecast ▾** next to the title: how many periods (3, 6 or 12 months; for other levels in their own steps) and an 80% or 95% range. Of ten values, about eight fall into an
  80% range, and two do not.
- **The test:** Dixi hides the last periods, forecasts them from the ones before, and compares. If simply repeating the year before (by day: the week before) is as good,
  Dixi uses that and says so. Read this line first: a forecast that was off by 30% is a rough idea, not a plan.
- **The total** of several periods has a range of its own. It is not the sum of the single ranges.
- **The period that is not over yet** is the first one forecast. What it holds so far is drawn, but not used.
- **How much past it needs:** 56 days, 104 weeks, 24 months, 8 quarters or 6 years, complete and without gaps. If enough periods follow a gap, Dixi uses only those and says so. The line must not be split by a color, sorted by value, or be a
  running total or a comparison. Otherwise Dixi says why there is no forecast.
- **What it does not know:** promotions, price changes, new stores, and holidays that move between months, such as Lunar New Year. By day, it knows the days of the week, but not the
  seasons of the year.
- A forecast is not data: it is not in the CSV file, in totals or in filters. In a report it is worked out again after each refresh.
- The method is exponential smoothing with a fading trend and a season (Holt-Winters), as in most tools for analysis. It runs in the page; no data is sent anywhere.

## Control limits

On a line, double-click **Control limits** under **Analytics**, or drag it onto the chart (on a tablet or phone, tap it). They show whether a number
moves more than it usually does.

![Orders by month with control limits: no month is outside the usual range](img/explore-control-limits.png)

- The middle line is the mean. The limits are the mean plus and minus 2.66 times the average difference between neighboring points
  (an individuals chart).
- A red diamond is a point outside the limits. Orange squares are 8 or more points in a row on the same side of the mean.
- The current period, such as this month, and later ones are drawn pale and left out. So is every period that a date filter cuts, such as a
  quarter when the filter keeps only one of its months. When you select days from a list, a month counts as cut unless all its days are selected.
- Periods without a value are skipped, not counted as 0, and the line below the chart says how many.
- The periods must be in the order of time. Running totals, totals to date and moving averages are refused: each point holds the ones before it.
- A lower limit below zero is shown as calculated, also when the number itself cannot be negative.
- You need one line with at least 10 points, on a date, a number, or a field with an order in the model.

## Funnel plot

It compares a rate, such as returned orders, between stores of different size. Put the part on **Rows**, the whole on **Columns**, the stores on
**Detail**, and click **Funnel plot** in **Show Me**. Do not mix it up with the **Conversion funnel**, which shows the steps of a process.

A small store can have a high rate by chance; a large one hardly can. The two curves show how far from the overall rate a
store of each size gets by chance alone: 95% of stores stay inside the dashed curve and 99.8% inside the solid one. Stores outside have a
name, a square (outside 95%) or a diamond (outside 99.8%). Look at the diamonds first: with 40 stores, about two are outside 95% without any
reason. The limits are exact binomial limits, so they also hold for small stores. Both fields must be counts, and the part cannot be larger
than the whole; otherwise Dixi says which value is wrong. A store where one of the two is empty is left out and counted below the chart:
empty is not 0.

## Before you act on it

1. Read the sentence below the chart, not only the line. It says how sure the result is and how many points it uses.
2. Ask what happened in that period: a promotion, a closed store, a holiday, a change in how the number is counted. The [handbook](handbook.md) may know.
3. Look at the rows behind an unusual point: click it → view the rows. Often it is the data, not the business.
4. Two numbers that move together do not prove that one causes the other.

## Common problems

| Problem | What to do |
|---|---|
| Dixi says why there is no trend line | It needs at least 3 points that follow each other: a date, a number, or a field with an order in the model. |
| Dixi says why there is no forecast | The past is too short or has gaps, or the line is split by a color or sorted by value. Use a longer period or a coarser date level. |
| A trend differs from the one you saw last week | Periods that are not over yet do not count. A finished month has joined the calculation. |
| **Worth a look** lists nothing | Nothing is unusual, or the model has no date field or less than 28 days of data. |

## Next

- Get a message when a number crosses a limit: [schedule-a-report.md](schedule-a-report.md#alerts)
- Compare with last year in a formula: [calculated-fields.md](calculated-fields.md)
