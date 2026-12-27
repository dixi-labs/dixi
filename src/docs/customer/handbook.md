# Write the company handbook

Write down what people at your company know and the data does not say. Every AI connected to Dixi then knows it too.

**For** everyone who can edit a report (to write) and for admins and department owners (to approve). **You need** nothing else; five entries are a good start.

![The handbook: terms, exclusions, events and thresholds, and when each one is sent to an AI](img/handbook.png)

## Add an entry

1. Open **Catalog → Handbook** and click **New entry**.
2. Choose the type and write **one fact** in one or two sentences.
3. Under **Sent to AI**, choose **Always**, or only when the AI looks at one of the tables you select.
4. Save. The entry is a draft until it is approved: an admin approves entries of the company, an owner of a department those of that department.

| Type | Example |
|---|---|
| Term | “Express” stores are shops smaller than 200 m². |
| Convention | The fiscal year starts on 1 April. |
| Exclusion | Training shops do not count in sales figures, unless the person asks for them. |
| Event | 3 to 4 November 2026: the tills were offline and most sales are missing. |
| Threshold | Shrinkage of a shop above 2 % of net sales is bad. |

An AI receives approved entries only. A changed entry is a new draft, and the approved text stays in use until the new one is approved.

## Rules that help

- **Send exclusions always.** An AI that reads only the sales table does not see an entry about the store list.
- Events are sent until 13 months after their last day. After that an AI finds them only when it searches those dates.
- **Retire** an entry that is no longer true. An entry nobody has checked for 12 months is marked **Check again**.
- People who only read reports do not see the handbook. AI assistants outside your company receive its text when a person connects
  them or copies a request into a chat, so do not enter personal data or unannounced plans.
- Formulas belong in **Catalog → Metrics**, where Dixi checks reports against them. The handbook informs the AI; it does not check
  whether a report follows an entry.

## Check what the AI gets

**What AI receives** shows the exact text for a table. Entries sent always may take 4,000 characters together, and those of one table
2,000. Beyond that Dixi refuses the approval and names the longest entry; nothing is shortened without your knowledge.

Then ask a connected AI a question that needs the entry, e.g. *Why are the sales of 3 November so low?*

## Common problems

| Problem | What to do |
|---|---|
| The AI does not know an entry | It is still a draft, or it is sent only for another table. |
| The approval is refused | The text is too long. Shorten the entry that Dixi names, or send it only for its table. |
| The AI knows the rule but the report ignores it | The handbook informs the AI and checks nothing. Put the formula into **Catalog → Metrics**. |

## Next

- One formula for every report: [metrics-catalog.md](metrics-catalog.md)
- Connect an AI: [build-reports.md](build-reports.md)
