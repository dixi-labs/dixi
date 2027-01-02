# Give reports your own look

Choose the colors once. Dashboards, reports and every page an AI builds for you then look like they come from one company, in light and in dark.

**For** admins (to set the design) and everyone who builds reports (to use it). **You need** nothing else. Three ways, from the quickest:

| You want | Do this |
|---|---|
| A good look now | Choose one of the [looks of Dixi](#1-choose-a-look) |
| Your own colors | Set the main color, or write a [DESIGN.md](#2-set-the-design-of-your-company) |
| Your AI to follow your rules | Keep a DESIGN.md: [your AI reads it by itself](#3-build-with-an-ai) |

## 1. Choose a look

Open a dashboard, click **Theme**, and choose one under **Look**: Dixi, Harbor, Paper, Forest, Clay, Graphite or Plum.

![The Theme panel beside a dashboard in the look Harbor](img/theme-looks.png)

- **Easy to tell apart for color-blind readers:** in Harbor, Paper, Forest, Clay, Graphite and Plum, every two of the six chart colors look different to a
  reader with red, green or blue color blindness. Every version of Dixi is tested for it. In the look Dixi this holds for colors that stand side by side. The panel
  tells you which of the two you have.
- Green for good and red for bad stay the same in every look.

### Light mode and dark mode

Every look has both. Under **Light or dark**, **Auto** follows the device of the reader. Or choose one mode for everybody, for example dark for a screen on the wall. On paper a page is always light.

For a report whose page an AI declares, ask for it in words: *“Use the look Clay”*. The same report in light and in dark:

![A report in the look Clay, light](img/design-report-light.png)

![The same report, dark](img/design-report-dark.png)

## 2. Set the design of your company

A **DESIGN.md** is one text file that says how pages look: named colors at the top, rules in plain words below. Many AI tools can read this form.

1. Open **Settings → Design of reports**.
2. Under **or start from**, choose your main color or a look of Dixi. Or click **Upload a file…** if you have a DESIGN.md.
3. Change the text. The two small pages show how it will look, and the list below them says what Dixi read.
4. Fix what is marked in red, then click **Save**. Nothing changes before that.

![Settings, Design of reports: a light and a dark preview, what Dixi read, and the text of the file](img/design-settings.png)

Dashboards with the look **Company** use it at once, and a report whose page an AI declared at its next refresh. A report made from a dashboard keeps the colors it was
made with until you make the draft again.

### The colors Dixi reads

The file begins with a head between two lines of `---`:

```yaml
---
name: "Harbor Lane Market reports"
colors:
  primary: "#0b6e4f"
  background: "#f0f7f4"
  card: "#ffffff"
  border: "#d5e5de"
  text: "#102a22"
  text-muted: "#4d6a60"
  background-dark: "#0c1a15"
  card-dark: "#14261f"
  text-dark: "#e3f0ea"
  chart-1: "#0b6e4f"
  chart-2: "#c8a747"
---
```

| Name | What it colors | Without it |
|---|---|---|
| `primary` | The main series, the selected tab, links. If there is a `chart-1`, that one | The main color in **Settings → Branding** |
| `background`, `card`, `text` | The page, its cards and its words. All three are needed | The page of Dixi |
| `border`, `text-muted` | Lines, and smaller words | Made from the card and the text |
| The same with `-dark` | The dark page | The dark page of Dixi |
| `chart-1` to `chart-6` | The series of a chart, in this order | Dixi adds colors that fit |

- Names that other tools use work too, such as `canvas`, `surface`, `ink`, `foreground`, `on-surface` and `hairline`.
- Colors are written as `#rrggbb` or `#rgb`. Others, such as `rgba(…)`, are for the AI only.
- A page that nobody could read is never drawn. If the text is too pale for its card, Dixi keeps its own page and says so.
- **Color-blind readers:** if two of your chart colors look alike to them, the list names the two. To be safe, start from Harbor, Paper, Forest, Clay, Graphite or Plum and
  change only `primary`, the background and the text.

### Start from a design you found

Collections such as [getdesign.md](https://getdesign.md) offer DESIGN.md files written after well-known websites. Download the `.md` file, then upload it in Dixi.

- Dixi is not connected to them, and does not check what they offer. Read the terms of the collection first.
- These files describe the style of **another** company. Take ideas from them, and use your own name, logo and colors in what you publish.
- Most of them are made for websites: they have no chart colors and no dark page. Dixi fills in both, and you can add them yourself.
- **Read the file before you save it.** An AI gets the whole text. Dixi tells it that the file is only about looks, and never opens an address in it, but remove what is not about
  design.

## 3. Build with an AI

**With your AI connected to Dixi** there is nothing to do. It asks Dixi for the design (`get_design`) before it builds a report, an app or a web page. To be sure, say so:

> Build a report of sales by region and month. Use the design of our company.

To compare, ask for a look by name: *“Show me the same report in Harbor and in Paper, dark.”*

**With a chat that is not connected**, **Build with AI** puts the look into the brief you copy. When you change an app or a page written in HTML, the brief holds the whole DESIGN.md.

**With another tool**, such as a code editor with an AI: click **Download** in **Settings → Design of reports** and put `DESIGN.md` into the folder of your project.

An AI follows such a file well, but not always to the letter. Dashboards and declared pages are drawn by Dixi, so their colors are exact. Check a page the AI wrote itself before you
publish it.

## Questions

**Do dashboards I already have change?** No. They keep their colors until somebody chooses another look.

**Who can change the design?** Admins. Everyone who builds reports can use it, and their AI can read it.

**I removed the DESIGN.md. What happens?** Dashboards with the look **Company** use your main color, or the colors of Dixi if there is none.

**Does it change the app around the reports?** No. The name, logo and top bar are in **Settings → Branding**.
