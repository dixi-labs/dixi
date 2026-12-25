# Why Dixi exists, and where it is going

## BI after drag-and-drop

We believe the next generation of BI is **written by AI and published as HTML**. You describe the report, AI writes the queries and
the page, a person approves it. Nobody drags charts onto a canvas, and nobody is held back by the visuals a tool happens to ship.

What does not change is why companies have BI at all: numbers that people can rely on. That part still needs a data model, one
definition per metric, access rules, refresh and history. **AI is the author. Dixi is the publisher.**

| Part of BI | Before | With Dixi |
|---|---|---|
| Building the report | Drag and drop, one visual at a time | AI writes it as HTML, from your definitions |
| Data model | Inside the BI file | Read from the SQL and checked: tables, joins, keys |
| Metric catalog | Often a wiki page | Certified definitions; a report that differs needs a written reason |
| Access | Usually per workspace or role | Per person and per row, cut on the server |
| Refresh and history | Usually the latest numbers | Each refresh is a period you can open again |
| Publishing | Often a licence per reader | One link, no fee per reader |

Our goal is to make Dixi **the fastest way from a question to a published report that people can trust**.

## Why Dixi exists

More and more people ask AI to build their reports as HTML — and the reports are good.

**Why HTML?** Because it can be anything: a dashboard, a one-page brief, a mobile scorecard, a custom chart no BI tool ships.
Design stops being the bottleneck — you describe what you need, and AI does the building and the polishing.

**Why not just use an enterprise BI platform?** It works, but the cost often grows with every reader (per-user
licences, or a large capacity before readers are free), heavy reports can be slow at peak hours, and every new layout
has to fit inside the visuals the tool ships. A static HTML report served from your own
server loads fast, costs nothing per extra reader, and can look exactly the way the business needs.

But a report in a chat window is not yet a report a team can rely on. The same questions come back every week:

- **How do we share it without exposing raw data?** An HTML file carries its whole dataset; anyone can open the source.
- **How does it stay up to date?** A file is a snapshot. Next week someone rebuilds it by hand.
- **How do we stop depending on a chat session?** A report that exists only because someone prompted an AI on Monday is not a process. It has to run every day, on its own.
- **Where are the metrics and decisions written down?** Which revenue definition, which filters, which targets — in a versioned spec, not in someone's head.
- **Where do all these reports live?** Not scattered across chat threads, inboxes and download folders.
- **How does each reader see only their own numbers?** A store manager sees their store; a regional lead sees their region.
- **How does AI build reports fast — and get the numbers right?** A generic chat guesses column names and metric definitions. It needs your model, your templates and a way to hand the result over.

Dixi is our answer: **let AI do what it does best — design the report — and give everything after that a proper home.**

| The question                       | What Dixi does                                                                 |
|------------------------------------|--------------------------------------------------------------------------------|
| Share without exposing raw data    | Reports are served behind sign-in; each reader receives only the data they may see |
| Keep it up to date                 | Read-only connectors and a scheduler refresh the data; every refresh is a new data period |
| Don't depend on a chat session     | AI builds the report once; after that it runs as a daily workflow, no AI needed |
| Write down metrics and decisions   | A `spec.json` per report and a shared semantic layer, reviewed before publishing |
| One place for every report         | Workspaces, one permanent link per report, version history                     |
| Right people, right numbers        | Row-level security per person or group, with a “view as” preview               |
| Fast, correct reports from AI      | A Claude skill/plugin and an MCP server for Claude and ChatGPT: the AI reads your semantic layer and templates, builds the report and submits it to Dixi as a preview — one review, then publish |
