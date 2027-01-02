# Build a report with AI

Describe a report in words, let an AI write it, check the numbers and publish it.

**For** people who make reports. An AI writes it, Dixi runs it and shows a preview, and you check the
numbers before it is published. There is no formula language to learn, but you must know what the right number is.

To build something people *use*, such as a calculator or a checklist, see [add-an-app.md](add-an-app.md).

To practice with sample data and a ready answer to paste, follow [first-report.md](first-report.md).

| Role | May |
|---|---|
| **Viewer** | Open, filter, print, download Excel |
| **Editor** | Also build reports and send drafts, refresh the data, set the schedule |
| **Report owner** | Also share and rename the report |
| **Admin** | Also connect data sources and publish |

## 1. Have the data ready

- **To try right away:** an admin clicks **Load samples** in the **Get started** box of the **Library**. Dixi adds four sample
  reports, the table `sample_sales`, and the model **Harbor Lane sales** to open in **Explore**. All numbers are fictional.
- **Your own data:** an admin connects the database, Google Sheets or Excel under **Connections**. See
  [connect-your-data.md](connect-your-data.md).
- **Not stored anywhere yet:** create a table under **Data entry** and fill it in.

## 2. Describe the report

Click **Library → ＋ Add → Build with AI**, then **Start** under **Use any AI chat**. Write as if you gave the task to a new colleague. Any language works.

![Describe the report and choose the data](img/first-report-describe.png)

A good request answers five questions:

| Question | Example |
|---|---|
| Who reads it, to decide what? | Regional managers, in the Monday morning meeting |
| Which numbers, and how are they calculated? | Revenue without returns, number of orders, average order value |
| Broken down by what? | By month and by store |
| Which period, compared with what? | This month to date, against the same days last year |
| Who may see which part? | Each regional manager sees only their own region |

The last one matters most: without it, everybody who can open the report sees all the data.

Click **Next: choose the data**, name the report, select the connection and the main table, then click **Generate brief**.

## 3. Let the AI write it

1. Click **Copy and open ChatGPT**, or Gemini or Claude. Paste into the chat and send. The text contains table names, column names and
   the notes of your company handbook that apply. It contains **no rows of data**.
2. If the AI asks something, answer in the chat.
3. Copy the answer with the **Copy** button under it, not by selecting text with the mouse.
4. Paste it into Dixi and click **Check and preview**.

![The preview appears in Dixi](img/first-report-preview.png)

**You want a certain chart?** Open **Dashboard builder → ＋ Add chart → Chart gallery** to see which one fits your question and what data it needs. Then write its name in
**Requested change**, for example *show the complaints as a Pareto*. You can also ask for:

- **one small chart per region** (or team, product, month), all on one scale: *show the revenue per month, one chart per region*;
- **lines that explain a chart**: the average, the trend, a moving average, a target range, or an event: *mark the summer sale from 1 July to 31 August*.

If something is wrong, Dixi writes the message to send back to the AI. To change something, write it in **Requested change** and send the
new request in the same chat.

## 4. Check the numbers, then publish

So far, only you and the admins see the report. Before it is published, check:

- Does the total of a closed period match a number you trust?
- Which days does the data cover?
- Is something counted that should be left out, such as test stores or canceled orders?

An admin opens **Library → Drafts**, clicks **Publish**, reads the dates of the data, ticks the confirmation and clicks **Publish**. If you
are an editor, the draft waits for an admin; afterwards you own the report.

From now on Dixi refreshes the report on its schedule, without an AI. Change the time in the **Schedule** tab.

![The Schedule tab: every day at 07:00, with weekly, monthly and fixed dates as further choices](img/schedule.png)

## 5. Share it, and decide who sees which rows

On the row of the report, choose **⋯ → Manage** and open the **Sharing** tab.

![The Sharing tab: Ana sees the North, Ben sees the South](img/first-report-sharing.png)

1. **Report access:** add a person or a group and select **Viewer**.
2. **Row-level security:** select each person and the part of the data they may see, then click **+ Add**.
3. Click the eye next to a name, then **Open as this person**, to see exactly what that person will see.
4. **Copy report link:** send one address to everybody.

![One address: Ana sees the North, Ben sees the South](img/first-report-two-people.png)

> The report should be split by person, but there is no **Row-level security** box? **Do not share it yet.** This report shows all the data
> to everybody. Open **Library → ＋ Add → Build with AI → Change a report**, write “each person sees only their own region”, and publish the new version.
> If people already use the report, follow [add-row-security.md](add-row-security.md), so that nobody suddenly sees an empty page.

A person who is added to the report but has no rule sees no numbers.

## 6. Change a report that is in use

Open **Library → ＋ Add → Build with AI → Change a report**. The change is a draft too: readers keep the current version until the new one is published. The
**Publish** dialog lists what changed and which numbers are different now.

![The Publish dialog: a row filter changed, and revenue of November is 18.5% lower than in the published version](img/publish-changes.png)

To go back, open the **History** tab and click **Use this version**.

## Start from charts you made yourself

You do not have to begin with a sentence. Make the charts first, then let an AI finish the report:

1. In **Explore**, make a chart and click **Add to dashboard**. Repeat for each chart. This needs a model of your data, see [create-a-model.md](create-a-model.md).
2. Open **Dashboard builder**. Move and resize the charts (see [below](#move-and-resize-the-charts)). Click **ⓘ** on a chart and write in
   its note what should still change, e.g. *compare with last year*.
3. Click **Versions → Make report draft**. Dixi writes the queries, makes the page and shows a preview with real numbers. No AI is needed for this.
4. Click **Continue with AI** in the message, or later on the page of the draft in **Library → Drafts**. Write what should change.

### Move and resize the charts

| To | With the mouse | With the keys, on the selected chart |
|---|---|---|
| Move a chart | Drag its header. The outline shows its place and size when you let go. On a phone or tablet, press and hold first. | Arrow keys |
| Change its size | Drag its right or bottom edge, or the corner. Or choose a width in the toolbar above the chart. | **Shift** and the arrow keys |
| Fill the free columns of a row | **Fill row** in the toolbar | |
| Duplicate or remove it | **⧉** or **✕** in the toolbar | **Ctrl+D**, **Delete** |
| Take back a step | **↶** at the top | **Ctrl+Z**, and **Ctrl+Shift+Z** to do it again |

- **A chart stays where you drop it:** in any free place, beside a chart, below just one chart, or in a new last row.
- **The others make room.** A chart in the way moves down. When a chart goes away, the ones below it move up. All others stay. **Esc** while you
  drag puts everything back, and one **Ctrl+Z** takes back the whole step.
- Click a chart to select it. **Add chart** puts the new one beside it, or below it when there is no room. A new filter goes beside the other filters.
- A width that does not fit beside the chart's neighbours puts the chart in a row of its own below them.
- On a phone and a tablet, readers see the charts from top to bottom, and from left to right within a row.

### Format a chart

Click **Format** in the toolbar above a chart, or select the chart and press **Enter**. The panel opens on the right, and at the bottom of a narrow window. Every change shows
at once. Click another chart to format that one, and press **Esc** to close the panel. The panel shows only what the chart can do:

| Group | What you can set |
|---|---|
| Emphasis | **Highlight** one value: the others turn grey. A **reference line** with a value and a short label, for example a target |
| Labels | **Value labels** on or off. The **legend** at the top, at the bottom, or off |
| Numbers | **Full** (1,284,300) or **compact** (1.28M), 0 to 3 **decimals**, a **prefix** or a **unit** |
| Axis | **Grid lines**, an **axis title**. For a line and a scatter chart: start at zero, or **fit the data** |
| Color | One **main color** |

- **Columns, bars and areas always start at zero.** A cut axis makes a small difference look large.
- **Colors that the model gives to values come first,** see [Order and colors](create-a-model.md#order-and-colors-of-values). Then the highlight, then the main color,
  then the [theme](#a-theme-for-the-whole-dashboard). Green for good and red for bad never change.
- **Copy format** and **Paste format** carry the format to other charts. A message names what the other chart cannot show.
- **Reset** puts the chart back to automatic. **Ctrl+Z** takes back one choice, or one text you typed.
- **Row-level security:** the list under Highlight has only values from the rows you see. A reader who may not see the highlighted value gets the chart without the highlight.
- The format is also in View, in the report draft and in the downloaded `.html` file, which shows sample values. A template you share does not carry it.
- Widths are edited in a window of about 730 pixels or wider. On a narrower one the charts stack, as on a phone.

### A theme for the whole dashboard

Click **Theme** in the bar at the top. The panel opens where **Format** does. Format is about one chart, Theme about all of them, on every page.

![The Theme panel beside a dashboard in the look Harbor, with the note about color-blind readers](img/theme-looks.png)

| Group | What you can set |
|---|---|
| Look | The page, the cards, the words and the chart colors in one choice: **Dixi**, **Harbor**, **Paper**, **Forest**, **Clay**, **Graphite**, **Plum**, or **Company** for [your own](design-reports.md). **Light or dark**: always one of them, or **Auto**, which follows the device of the reader |
| Chart colors | **From the look**, or another set on the same page: **Ocean**, **Earth**, **Sunset**, **Accessible** or **Company** |
| Text | **Size**: small, medium or large. One **font** for the whole dashboard: Arial, Tahoma, Times New Roman, or the one of Dixi |
| Cards | **Border** or no border, **round** or **square** corners |

- **Easy to tell apart for color-blind readers:** in Harbor, Paper, Forest, Clay, Graphite and Plum, and in the set **Accessible**, every two of the six chart colors
  look different to them, whatever the kind of color blindness. In the other sets this holds for colors side by side. The panel says which of the two you have.
- **Company** uses your DESIGN.md, or else the main color in **Settings → Branding**. An admin sets both. If a shade is hard to see on a light or a dark card, the
  nearest one that reads well is drawn, and the panel says so.
- **A value with its own color in the model keeps it** in every theme. With other colors than those of Dixi, charts with one bar for each value show it too.
- **Larger text needs room.** The cards keep their size, so a table shows fewer rows and a legend may take a second line.
- The theme changes no font or color of a single chart. For that use [Format](#format-a-chart).
- **Ctrl+Z** takes back each choice. **Reset** goes back to the look of Dixi.
- The theme is also in View, in the downloaded `.html` file and in the report draft. Nothing is loaded from another website. A report keeps the
  brand color it was made with: after a change in Settings, make the draft again. A template you share does not carry the theme.

### Let readers choose the period, the region…

**Dashboard builder → Add chart → Filter**, then select the **Field** in the panel that opens.

- A **date** field gives periods: this year, last 12 months, a year, or from one day to another. **Earliest period in a report** says how many
  earlier years the report carries: more years make a larger file.
- Any **other** field gives a list with a search. Readers select one value or several.
- What is selected when you save is what the page opens with. Readers go back to it with **Reset filters**.
- The period of the filter **replaces** the period of each chart. A list is added to the filters the chart has already.
- A filter works on what stands on its page. A filter on **Every page** works everywhere.
- Charts of two models: select the matching field of the other model in the same panel. A chart that a filter cannot reach says *Not filtered by …*.
- One chart should stay as it is, for example a total of the company? Click its **ⓘ** and tick **Ignore the filters of the page**.

### Show the single rows of a large table

A chart shows totals. Some readers need the rows behind them: one order, one delivery, one customer, in a table of millions of rows.
**Dashboard builder → Add chart → Detail table**, then click **ⓘ** and select the **Model** and the **Columns**.

- **The rows stay in your database.** The report file does not contain them. Dixi asks the database when a reader opens or filters the table, and shows
  at most 1,000 rows with the number of all rows. Readers see *Charts as of …* and *Rows as of …* when the two were read at different times.
- **Select the date of the rows** and the period the table opens with. Databases read less, and answer faster, when a question has a period. Best is the
  column your table is partitioned or clustered by. A period filter of the page on this date takes its place.
- **Look up** lets readers find a value in all dates, such as an order number. Select it only for columns where one value has a few rows.
- The filters of the page work on the table too. A click on a chart does not: the table then says *Not filtered by …*.
- **Row-level security is the same as in the charts.** A reader never gets the rows of another store, whatever they type. If a model limits rows, the
  dashboard needs at least one chart of a model with the same limit.
- Readers must be signed in. In a share link, an e-mail or a downloaded file the table says *Sign in to Dixi to see the rows.*
- Dixi refuses the draft when the model has **access to individual rows** switched off, or when its connection works with the sign-in of one person.
- An AI cannot make a detail table yet. It can change the rest of a report that has one, and a second person checks every change to the table.

Each new question is a query on your database, which may cost money. The same question is asked once: its answer is used again until the
report is refreshed, and at most until the end of the day. **Refresh** under the table asks again.
Limits: [settings.md](settings.md).

### Several pages

Click **＋ Add page** above the charts. Readers see tabs. New charts go to the page that is open; click **ⓘ** on a chart to move it to another page, or to
**Every page**. When you remove a page, its charts move to the page next to it.

![Build with AI: Change a report, with the draft Regional sales selected and a request for the AI](img/draft-continue.png)

The AI reads your charts, their notes and the queries, and sends the next version of the same draft. Repeat until it is right. Nobody but you
and the admins sees it until it is published. If row-level security limits the draft, the AI cannot remove the limit.

If you are happy with the draft as it is, publish it without an AI. When you click **Make report draft** again, the draft is made from the
dashboard again, and the changes of the AI are no longer in it. They stay in the **History** tab.

## Common problems

| Problem | What to do |
|---|---|
| **No files found in this answer** | Part of the answer is missing. Copy it again with the **Copy** button of the chat. |
| **The answer is cut off** | Write “Continue exactly where you stopped” in the chat, then paste both parts in order. |
| A number is wrong | Write the right number and how it is calculated in **Requested change**. A rule for many reports belongs in **Catalog → Handbook**. |
| A filter shows no field to select | The dashboard has no chart of a model yet. Add one from **Explore** first. |
| **The period to compare with begins before the data of this report** | Click the date filter in the builder and choose an earlier **Earliest period in a report**, then make the draft again. |
| A reader sees no numbers | There is no rule for this person, or its value does not match the data (`North` is not `north region`). |
| A detail table is slow | Select a shorter period, and a date the table is partitioned or clustered by. A data warehouse that was idle needs a moment to start. |
| The report is not refreshed | The **Activity** tab shows the reason. Admins also see it under **Health**. |

## Read more

- Row rules once for all reports, from Excel or your HR system: [data-scopes.md](data-scopes.md)
- Move a report from Power BI, Tableau or Excel and compare the numbers: [move-a-report.md](move-a-report.md)
- One definition of each number for every report: [metrics-catalog.md](metrics-catalog.md)

## Next

- Give access: [share-a-report.md](share-a-report.md)
- Refresh on a schedule: [schedule-a-report.md](schedule-a-report.md)
