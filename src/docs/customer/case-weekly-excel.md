# Example 3: you rebuild the same Excel report every week

Every Monday, Tom gets an Excel file with the food that the four stores of Harbor Lane Market threw away. He copies it into another file, removes the totals, repairs the
pivot table and sends a picture of it by email. One hour, every week.

In this example you explain to Dixi **once** how to read the file. After that, Monday means: upload the file, done.

**You learn:** what a table for a report looks like, how cleaning steps get you there, and how a report stays up to date.

**You need:** Dixi with an admin account, any AI chat, and three files:
[week 47](files/food-waste-week-47.xlsx), [week 48](files/food-waste-week-48.xlsx), [week 49](files/food-waste-week-49.xlsx).

![The finished report: the last week, all weeks, and where the waste is](img/case-weekly-report.png)

---

## 1. Why the file does not work as it is

Open week 47. A person reads it without any trouble:

| Food thrown away (value in $), week 47 | | | | |
|---|---|---|---|---|
| Filled in by the store managers, checked by Tom | | | | |
| | | | | |
| **Store** | **Category** | **16 Nov** | **17 Nov** | **…** |
| Old Town | Bakery | 25.8 | 18.1 | … |
| | Dairy | 11.7 | 11.5 | … |
| … | | | | |
| **Total** | | 333.4 | 349.8 | … |

A report cannot use it, for four reasons: the table starts in row 4, the store is written only once per group, the days are
**columns**, and the total would be counted as one more store.

What a report needs looks boring: **one row for one fact**, and every row complete.

| Store | Category | Date | Value |
|---|---|---|---|
| Old Town | Bakery | 2026-11-16 | 25.80 |
| Old Town | Bakery | 2026-11-17 | 18.10 |
| Old Town | Dairy | 2026-11-16 | 11.70 |

Do not ask the store managers to fill in this second form. The first one is easier for people. Let Dixi translate.

## 2. The question

Tom changes the standing orders once a week. So: **which store should order less of what?** One number is enough, the value of the food thrown away,
split by week, store, category and weekday.

## 3. Explain the file once

1. **Data entry → + New → Upload file**. Name it *Food waste*. Leave **Append**: each week is added to the others.
2. Under **Cleaning steps**, click **Set up steps**, then **Choose a sample file**, and choose week 47.
3. Dixi looks at the file and lists what it found: the header row, the total, the gaps in the store column, the days that should be rows.

   ![Found in this file: four suggestions](img/case-weekly-found.png)
4. Click **Add all**. Every step says what it did, and below you see the rows before and after: **16 rows in, 112 rows out** (4 stores × 4 categories × 7 days).

   ![The steps, with the result of each one](img/case-weekly-steps.png)

   Read this list once, slowly. It is the hour that Tom spent every week.
5. Click **Use these steps**.

## 4. Protect yourself from Monday mornings

Sooner or later, somebody uploads the same week twice, and the waste doubles. Prevent it now: under **Columns**, click **Rules** at *Store*, *Category* and *Date*, and
select **Part of the unique key** for all three. It means: there can be only one value for one store, category and day.

Click **Save**.

## 5. Upload two weeks

Under **Add data**, choose week 47. Compare one number: the **Total** row of the file is dropped, and it should be. Click **Submit 112 rows**. Do the same with week 48.

![Week 48: what the steps did, and 112 rows that passed the checks](img/case-weekly-check.png)

Try week 48 once more. Dixi refuses it, and nothing is saved:

![The same week again is refused](img/case-weekly-twice.png)

> Keep week 49 for later. It is your next Monday.

## 6. Build the report

**Reports → Build with AI → Start** under **Use any AI chat**:

```text
Who reads it, and when: Tom, every Monday.
What he decides with it: which store should order less of what.
The number: food thrown away = sum of "Value", in US dollars. Lower is better.
Split by: the last week compared with the week before; all weeks as stacked columns by store;
a heatmap of store and category for the last week; and the weekdays (Mon to Sun) over all weeks.
One row of the table is one store, one category and one day.
Rows that do not count: none.
The dates: column "Date", everything in the table.
```

Choose **Dixi tables**, the table `food_waste`, **All dates** and **No comparison**. Give the brief to an AI and paste its answer, or paste
[the answer at the end of this page](#an-answer-you-can-paste).

**Check:** add up the seven totals in row 21 of week 48. It is **2,570.00**, so the first number of the report must be **$2.57K**.

Publish it: **Reports → Drafts → Publish**.

## 7. The next Monday

Now do what Tom does from now on:

1. **Data entry → Food waste → Upload file**, choose week 49, **Submit**.
2. Open the **⋯** menu of the report and click **Refresh data**. If you do nothing, the report reads the new rows by itself at its next refresh, every day
   at 07:00.

The report now shows three weeks, and the first number is $2.58K. The link is the same, so nobody has to be sent anything. If Tom wants to remind
people, he can schedule an email or a message to a channel, see [user-guide.md](user-guide.md).

The store managers can also upload the file themselves: add them under **Settings → Who can upload**. Then Monday is not Tom's work at all.

## 8. Read the answer

- The total hardly moves: $2.68K, $2.57K, $2.58K. This is what Tom's pivot table showed, and why nothing happened.
- **Station Road throws away $252 of bakery in one week**, the other stores $137 to $180. So Station Road should order less bread. That is the answer to the question.
- **Sundays are about 40 % higher** than other days, in all stores. That is the next question: is the Saturday order too large?

> **One step further.** A bigger store throws away more because it sells more. The fair number is waste ÷ sales. When you have the sales per store, upload them the same way and ask
> for that rate. A first report that raises a better question has done its work.

## The same with your own file

| Your file has | Step |
|---|---|
| A title or a logo above the table | **Header row** |
| A total at the bottom or subtotals in between | **Drop rows** |
| Merged cells, or a name written once per group | **Fill down** |
| One column per day, week or month | **Turn columns into rows** |
| Several sheets | **Pick the sheet** |
| Numbers such as `1.234,56` or dates such as `12/31/2026` | **Read numbers**, **Read dates** |

If next week's file looks different, for example because someone inserted a row above the table, Dixi stops and says which step did not fit. It does not guess. All steps are explained in
[connect-your-data.md](connect-your-data.md#cleaning-steps-for-messy-files).

## An answer you can paste

```text
===== FILE: spec.json =====
{
  "title": "What do we throw away",
  "period": { "window": "all", "until": "now", "history": true, "compare": "none" },
  "suggest": { "times": ["07:00"], "on": "daily" },
  "queries": [{"label": "main", "connection": "dixi", "file": "queries/main.sql", "time": "day"}],
  "model": {
    "scope": ["Food that was thrown away, at the value the store managers entered"],
    "columns": {
      "day": { "label": "Date" },
      "weekday": { "label": "Weekday", "use": "breakdown", "order": ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] },
      "store": { "label": "Store", "use": "filter" },
      "category": { "label": "Category", "use": "filter" },
      "waste": { "label": "Food thrown away" }
    },
    "metrics": [
      {
        "id": "waste",
        "name": "Food thrown away",
        "formula": "SUM([waste])",
        "format": "money",
        "good": "down",
        "desc": "Value of the food the stores threw away"
      }
    ]
  },
  "page": {
    "subtitle": "Harbor Lane Market · every Monday",
    "currency": "USD",
    "filters": ["store", "category"],
    "blocks": [
      { "chart": "kpi", "metric": "waste", "query": "main", "grain": "week", "compare": "previous" },
      {
        "chart": "stacked",
        "metric": "waste",
        "query": "main",
        "by": "day",
        "grain": "week",
        "split": "store",
        "title": "Food thrown away per week"
      },
      {
        "chart": "heatmap",
        "metric": "waste",
        "query": "main",
        "by": "store",
        "split": "category",
        "grain": "week",
        "period": "latest",
        "title": "Where is it? Last week by store and category"
      },
      {
        "chart": "bar",
        "metric": "waste",
        "query": "main",
        "by": "weekday",
        "period": "all",
        "title": "On which weekday? All weeks"
      }
    ]
  }
}
===== FILE: queries/main.sql =====
SELECT "Date" AS day, substr('SunMonTueWedThuFriSat', CAST(strftime('%w', "Date") AS INTEGER) * 3 + 1, 3) AS weekday,
       "Store" AS store, "Category" AS category, ROUND(SUM("Value"), 2) AS waste
FROM "food_waste"
WHERE "Date" >= '{{from_date}}' AND "Date" < '{{to_date}}'
GROUP BY day, weekday, store, category
ORDER BY day, store, category
===== END =====
```
