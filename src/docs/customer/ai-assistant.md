# Turn on the AI assistant

Let people ask questions beside a report and get answers that Dixi calculates.

**For** admins and report owners. The assistant is **off** until an admin connects an AI provider.

People who can open a report see an **Ask** button at the top. They ask in their own language; the answer is one to four sentences,
the table behind it, and **How this was calculated**. Dixi calculates every number from the data of the report. The AI selects what
to calculate and writes the sentences; a number that the AI types itself is refused.

![A report with the panel Ask: a question about November, a short answer and the table behind it](img/assistant.png)

## What you need

1. `DIXI_SECRET_KEY` in `.env` (see [settings.md](settings.md#secrets)). Dixi encrypts the API key with it.
2. An account with an AI provider **in your company's name**, with billing. Dixi does not include AI usage; the provider bills you.
3. The server must reach the provider over HTTPS (port 443): `api.anthropic.com` or `api.openai.com`.

| Provider | Where to create the key |
|---|---|
| Claude | platform.claude.com → API keys. Chat subscriptions such as Claude Pro are a different product |
| OpenAI | platform.openai.com → API keys. Chat subscriptions such as ChatGPT Plus are a different product |
| OpenAI-compatible | A server that uses the format of OpenAI's Chat Completions with tools, for example vLLM or Ollama inside your network |

Create a key for Dixi alone and set a spending limit at the provider as well.

## Connect

1. **Settings → AI assistant**: select the provider, paste the key, **Connect**. Dixi tests the key and saves it only when it works.
2. Select a model and **Test and use**. The test is one short paid request; it checks that the model can use tools.
   We recommend a mid-size model (Claude Sonnet 5.6 in our trial). The smallest models are cheaper and answer simple questions well, but miss
   more when a question is vague or depends on the handbook.
3. Turn on **Ask on reports**.
4. For each report, its owner opens the report's **Sharing** tab and turns on **Ask on this report**.

A report needs metric definitions (the `model` block of `spec.json`). Reports without them say so in the same place.

![Settings, AI assistant: the model, the monthly limit and the questions per person](img/assistant-settings.png)

**A server inside your network.** Add its host and port to `.env`, then restart: `DIXI_AI_HOSTS=ai.internal.example:8000`. Without this,
Dixi refuses private addresses and plain `http://`.

**Key in `.env` instead of on the screen.** These settings win over the screen:

```
DIXI_AI_PROVIDER=claude          # claude, openai or compatible
DIXI_AI_KEY=...
DIXI_AI_MODEL=                   # optional; otherwise select it on the screen
DIXI_AI_BASE_URL=                # only for compatible, or for a gateway of your own
```

## What leaves your server

| Sent to the provider | Never sent |
|---|---|
| The question and the last questions of the same conversation | Rows of data |
| Metric names, definitions and units; column names | SQL, table names, connections |
| Values of the columns people group and filter by, for example store names | Name or email address of the person who asks |
| Small tables of results | Other reports |
| Handbook entries marked **Can be used to answer viewers** | All other handbook entries |

Values of columns are sent as they are. If a column holds personal or confidential data, select it under **Never send to AI** in the report's
Sharing tab: the assistant then cannot use the column, or metrics calculated from it. How long the provider keeps requests is decided by your
contract with the provider; read it before you turn the assistant on. Some models have their own rule: Claude Opus 5.6 keeps requests for 30 days.

## Who sees what

- Answers use only the rows the person may see. Row-level security applies before anything is calculated, so the AI never receives the other rows. Under each
  answer Dixi writes which part of the data was counted.
- Share links, guests, previews and printed reports do not have the assistant.
- The assistant cannot change, publish or send anything.
- Report owners see questions without a good answer, **without names**. This shows what is missing in the report.
- Dixi keeps a log on your server: who asked, when, which report, tokens and cost. The text of a question is erased after 90 days, the rest
  after 400 days. The panel tells people this before they ask.

## Cost and limits

**Settings → AI assistant** shows the questions, tokens and estimated cost of the month. The defaults are 20 dollars per month (5,000,000 tokens
when the price of the model is not known) and 30 questions per person per day. At the monthly limit the assistant stops until the next month; the
reports are not affected. The estimate uses list prices; the provider's invoice is what counts.

## Common problems

| What you see | What to do |
|---|---|
| No **Ask** button | Check the three switches: connected with a model, **Ask on reports**, **Ask on this report**. Previews and share links never have it |
| "Refused the key" | The key was deleted, or belongs to another provider. Create a new one, **Disconnect**, then connect again |
| "No credit left" | Add credit at the provider |
| "Cannot be reached from this server" | Allow HTTPS from the server to the provider in your firewall |
| "Did not use the tool it was given" | The model cannot use tools. Select another one |
| "The sentence could not be checked" | The AI typed numbers twice. The table shown is calculated by Dixi and is right. If it happens often, use a larger model |
| Answers are not available | Admins see the cause in **Settings → AI assistant** and on **Health** |

To stop at once: **Turn off all AI**. The key is kept. **Disconnect** deletes it.

## Next

- Let AI apps read and build reports: [Connect an AI client](https://usedixi.com/docs/mcp)
- Explain the numbers, so that answers use your rules: [handbook.md](handbook.md)
