# Example 4: you have a question and no data yet

“The line at the coffee corner is always so long.” Mia hears it often. Is it true? Always? Everywhere? The till knows when somebody pays, not how long they waited. There is no data.

Then make some. A form with five questions and one week are enough for a first answer.

**You learn:** how to collect data that can be used later, how much is enough, and how to report a small number of observations honestly.

**You need:** Dixi with an admin account, a phone, and any AI chat. You do not have to wait a week to try it: here are
the answers of the fictional week: [queue-checks.csv](files/queue-checks.csv).

![The finished report: the average wait by coffee corner and time of day](img/case-queue-report.png)

---

## 1. Turn the complaint into something you can count

“Too long” is a feeling. Decide what it means **before** you measure, otherwise the result will decide it for you.

| Vague | Something you can count |
|---|---|
| “long” | The last person in the line waits **more than 5 minutes** for their coffee |
| “always” | The **share** of checks with such a wait |
| “at the coffee corner” | Per **corner** and per **time of day** |

And the decision: if one corner is over the limit at one time of day, Mia moves a shift there. If it is everywhere, she needs another machine.

## 2. Decide how to look

Nobody can stand there with a stopwatch all day. Take samples: **four times a day, at each corner, someone looks at the line, once.** They watch the last person and note
how many minutes it takes until that person has their coffee.

Two rules make the difference between data and anecdotes:

- **Look at fixed times**, not when the line is remarkable. If people only fill in the form when they are annoyed, the result is always bad.
- **Also note the boring answer.** “0 minutes, nobody there” is an answer.

## 3. Make the form

**Data entry → + New → Fill in form**. Title: *Queue check*.

| Question | Type | Why this way |
|---|---|---|
| Day | Date | Not “today”: some people fill it in later |
| Coffee corner | Choose one: Old Town, Riverside, Hillcrest | A list. With free text you get “Old town”, “OT” and “oldtown” |
| Time of day | Choose one: Before 11:00, 11:00 to 14:00, 14:00 to 17:00, After 17:00 | You will compare these groups, so fix them now |
| Minutes waited | Number | A number, not “about 5” |
| People in line | Number | Easy to see, and it helps to explain the minutes |

Turn on **Keep the answer for the next entry** for *Coffee corner*. The same person usually stays at the same corner.

![The form: five questions, two of them with fixed answers](img/case-queue-form.png)

Five questions fit on one phone screen and take 15 seconds. Every further question costs you answers. Ask only what you will use in the report.

Click **Save form**. Under **Share**, create a link and send it to the colleagues at the three corners. They need no account.

![The form on a phone](img/case-queue-phone.png)

## 4. Collect for a week

Try it yourself first, at one corner, twice. You will notice at once which question is unclear. Then change it: on the first day this costs nothing.

After one week you have 3 corners × 4 times × 7 days = **84 checks**. To continue now, open the item, go to **Add data → Upload file** and choose
[queue-checks.csv](files/queue-checks.csv). A form and a file write to the same table.

## 5. Build the report

**Library → Build with AI → Start** under **Use any AI chat**:

```text
Who reads it, and when: Mia, once, to decide whether to move a shift or buy another coffee machine.
The numbers:
- Waits of more than 5 minutes: checks with Minutes_waited above 5, divided by all checks, as a percentage.
- Average wait: sum of Minutes_waited / number of checks.
- Checks: how many times somebody looked. Always show it next to the others.
Split by: a heatmap of the average wait by coffee corner (rows) and time of day (columns, in the order of the day),
and a table with all three numbers per corner and time of day.
One row of the table is one check.
Rows that do not count: none.
The dates: column "Day", everything in the table.
```

Choose **Dixi tables**, the table `queue_check`, **All dates** and **No comparison**. Then as in [example 1](case-raw-file.md#6-describe-the-report), or paste
[the answer at the end of this page](#an-answer-you-can-paste).

**Check by hand:** filter the file to *Old Town* and *Before 11:00*. Seven rows: 7, 8, 9, 8, 8, 2 and 2 minutes. That is 44 ÷ 7 = **6.29 minutes**, and 5 of 7 are above the
limit. Find the same numbers in the table of the report.

## 6. Read the answer, and do not say more than you know

- **Is it always?** No. In 9 of 84 checks, or 11 %, the wait was longer than 5 minutes.
- **Is it everywhere?** No. Five of the nine are at **Old Town before 11:00**. A look at the days: all five from Monday to Friday, none on the weekend.
- Three are at Riverside between 11:00 and 14:00. Hillcrest has one.

So Mia does not need a second machine. She needs one more person at Old Town on weekday mornings. If you did [example 1](case-raw-file.md), you have seen the same answer from the till: two different
sources that agree are worth more than one with many rows.

Be careful with small numbers. Behind “71 % at Old Town before 11:00” are **seven** checks. This is enough to try another shift plan for two weeks. It is not enough to say that
Hillcrest is better than Riverside. This is why the report shows the number of checks.

## 7. Then stop, or go on

- **Changed the shifts?** Collect for another week and compare. This is the part that most people forget, and the only way to know if it helped.
- **Question answered?** Close the form under **Options**. Not every report has to live forever.
- **Needed every week?** Then look for a source that nobody has to type in.

## The same with your own question

1. Which word in the complaint is a feeling? What would you count instead?
2. Where is the limit? Write it down before you start.
3. Who looks, when, and how often?
4. Which three to five questions, with fixed answers wherever possible?
5. What will you do if the result is high? And if it is low?

## An answer you can paste

```text
===== FILE: spec.json =====
{
  "title": "How long do customers wait",
  "period": { "window": "all", "until": "now", "history": true, "compare": "none" },
  "suggest": { "times": ["07:00"], "on": "daily" },
  "queries": [{"label": "main", "connection": "dixi", "file": "queries/main.sql", "time": "day"}],
  "model": {
    "scope": ["One check = one person looked at the line once and filled in the form"],
    "columns": {
      "day": { "label": "Date" },
      "store": { "label": "Coffee corner", "use": "filter" },
      "time_of_day": { "label": "Time of day", "use": "breakdown", "order": ["Before 11:00", "11:00 to 14:00", "14:00 to 17:00", "After 17:00"] },
      "checks": { "label": "Checks" },
      "too_long": { "label": "Checks with a wait of more than 5 minutes" },
      "minutes": { "label": "Minutes waited, added up" }
    },
    "metrics": [
      {
        "id": "too_long_share",
        "name": "Waits of more than 5 minutes",
        "formula": "SUM([too_long]) / SUM([checks])",
        "format": "pct",
        "good": "down",
        "desc": "Of all checks, the share where the last person in line waited more than 5 minutes"
      },
      {
        "id": "average_wait",
        "name": "Average wait in minutes",
        "formula": "SUM([minutes]) / SUM([checks])",
        "format": "number",
        "good": "down",
        "desc": "Minutes the last person in line waited, on average"
      },
      {
        "id": "checks",
        "name": "Checks",
        "formula": "SUM([checks])",
        "format": "number",
        "desc": "How many times somebody looked: with few checks, do not trust a percentage"
      }
    ]
  },
  "page": {
    "subtitle": "Harbor Lane Market · coffee corners",
    "filters": ["store"],
    "blocks": [
      { "chart": "kpi", "metric": "too_long_share", "query": "main", "period": "all" },
      { "chart": "kpi", "metric": "average_wait", "query": "main", "period": "all" },
      { "chart": "kpi", "metric": "checks", "query": "main", "period": "all" },
      {
        "chart": "heatmap",
        "metric": "average_wait",
        "query": "main",
        "by": "store",
        "split": "time_of_day",
        "period": "all",
        "title": "Average wait in minutes: where and when?"
      },
      {
        "chart": "table",
        "metrics": ["too_long_share", "average_wait", "checks"],
        "query": "main",
        "by": ["store", "time_of_day"],
        "period": "all"
      }
    ]
  }
}
===== FILE: queries/main.sql =====
SELECT "Day" AS day, "Coffee_corner" AS store, "Time_of_day" AS time_of_day,
       COUNT(*) AS checks,
       SUM(CASE WHEN "Minutes_waited" > 5 THEN 1 ELSE 0 END) AS too_long,
       SUM("Minutes_waited") AS minutes
FROM "queue_check"
WHERE "Day" >= '{{from_date}}' AND "Day" < '{{to_date}}'
GROUP BY day, store, time_of_day
ORDER BY day, store, time_of_day
===== END =====
```
