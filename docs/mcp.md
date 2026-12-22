# Connect your AI (MCP)

Dixi exposes an MCP server at `https://<your-dixi>/mcp` (Streamable HTTP, OAuth sign-in).

## Claude
Settings → Connectors → Add custom connector → paste the URL → sign in with your Dixi account.

## Claude Code
```bash
claude mcp add --transport http dixi https://<your-dixi>/mcp
```

## Other MCP clients
```json
{ "mcpServers": { "dixi": { "type": "http", "url": "https://<your-dixi>/mcp" } } }
```

## Example prompts
- “List the Dixi reports I can open and say in one line what each shows.”
- “Using the Store performance model, draft a weekly revenue report by region vs last year for review.”
- “Rebuild this Power BI report in Dixi. Read its old numbers with `compare_numbers` and fix what differs.”

AI-built reports are saved as **drafts**. An editor reviews and publishes them.
