# Start with a question

How to get from a question about your work to a report, when you have never made one.

You do not need to know HTML, SQL or what a “metric” is. You need a question about your work, and someone who will do something with the
answer. This page takes ten minutes to read, and then you pick one of four worked examples.

![From a question to a report: the question, the numbers, the rows, a check by hand, and only then the page](img/case-steps.png)

## The short version

People often start with the page: which charts, which colors. Start at the other end:

1. **Write down one question**, who asks it, and what they will do with the answer.
2. **Choose three to five numbers** that answer it. Not twenty.
3. **Look at your data and say what one row is.** Most wrong reports go wrong here.
4. **Work out one number by hand**, so that you can recognize a wrong report.
5. **Then let an AI write the report**, and compare it with your number.

Steps 1 to 4 are yours: no AI knows who reads your report and what they decide. Step 5 is typing work, and that is what the AI is for.

## 1. A question, a person, a decision

“A sales report” is not a question. Compare:

| Vague | Clear |
|---|---|
| A report about our coffee corners | **Mia** plans next week's shifts **every Sunday**. When does she need a second person behind the counter? |
| A delivery dashboard | **Lena** talks to the drivers **every Monday**. Which area breaks our promise of 60 minutes? |
| Something about waste | **Tom** changes the standing orders **once a week**. Which store should order less of what? |

A test: finish the sentence *“If this number is high, then …”*. If nobody does anything, whether it is high or low, leave the number out.

## 2. Three to five numbers

Take the decision and ask what you would want to know just before it. Nearly every useful number has one of these shapes:

| Shape | Example | Watch out |
|---|---|---|
| **How many** | Orders | Count each order once, also when it has three products |
| **How much** | Revenue | With or without tax, returns, canceled orders? |
| **How much each** | Average order value = revenue ÷ orders | Divide the totals. Do not take the average of averages |
| **What share** | On-time rate = on-time orders ÷ all orders | Say what “all” is. That is half of the meaning |

A **metric** is just such a number with a name and one written-down calculation, so that two people get the same result. That is all.

Then choose what to split the numbers by: store, weekday, product, area. This is called a **breakdown**, and it is usually where the
answer is. The total says *that* something is wrong, the breakdown says *where*.

## 3. What is one row?

Open the file or the table and look at three rows. Finish the sentence: *“One row is one …”*

| order_id | store | product | amount |
|---|---|---|---|
| 10001 | Riverside | Cheese toast | 5.20 |
| 10001 | Riverside | Croissant | 2.90 |
| 10003 | Riverside | Espresso | 2.80 |

This table has three rows but **two orders**: one row is one *product in an order*. Whoever counts rows here reports 50 % too many orders, and
the page looks perfectly fine. So write this sentence down and give it to the AI.

Look for two more things: a column that says a row should not count (`status` = canceled, test, deleted), and which date you mean when
there are several (ordered, paid, delivered).

## 4. One number by hand

Pick one small piece: one day, one store. Filter it in Excel, or count on paper. Write the result down **before** you see the report.
It is much harder to doubt a number that is already on a nice page.

## 5. Tell the AI

Fill in this text. It is the request you paste into Dixi, under **Library → ＋ Add → Build with AI**:

```text
Who reads it, and when:
What they decide with it:
The numbers, and how each one is calculated:
Split by:
One row of the table is one:
Rows that do not count:
The dates:
```

Dixi adds the names of your columns and the technical rules, and gives you one text for any AI chat. The AI sends back the report, Dixi runs it
on your data and shows a preview. Nobody else sees anything until it is published.

### And what is HTML?

It is the format of every web page. A Dixi report is a web page too: it opens on a phone, needs no program, and has one address
that you send to people. You never write HTML or read it. In the examples below, neither does the AI: it writes down which number goes
into which chart, and Dixi draws the page.

## Choose your starting point

Each example is a real case from start to finish, with a file to download, what to click, how to check the result and what usually goes
wrong. They all use Harbor Lane Market, a fictional company.

| Your situation | Example | Time |
|---|---|---|
| **I have a file** (an export, a data set from Kaggle) and do not know what to do with it | [case-raw-file.md](case-raw-file.md) | 30 min |
| **Our data is in a database**, and nobody has told me which numbers to show | [case-first-metrics.md](case-first-metrics.md) | 45 min |
| **I rebuild the same Excel report every week** | [case-weekly-excel.md](case-weekly-excel.md) | 30 min |
| **I have a question but no data at all** | [case-no-data.md](case-no-data.md) | 20 min, then a week of collecting |

You have no Dixi yet? See [quick-start.md](quick-start.md). To see how a finished report looks, click **Load samples** in the **Library**.
