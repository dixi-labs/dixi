# Dixi plugin for Claude

Declares the Dixi MCP server (`https://usedixi.com/mcp`, OAuth sign-in) and two skills: `dixi` (how to work with
Dixi reports) and `dixi-build-dashboard` (turn a Dashboard Builder version such as `DB-0012-v3` into a report, and
suggest layouts from the template library — what the builder's «Build with AI» button hands to Claude). Upload on claude.ai: Settings → Plugins → Upload a plugin → `dist/dixi-claude-plugin.zip`.

Build the zip (from the repo root):

    cd integrations/claude-plugin && python -c "import zipfile,os; z=zipfile.ZipFile('../../dist/dixi-claude-plugin.zip','w',zipfile.ZIP_DEFLATED); [z.write(os.path.join(r,f), os.path.relpath(os.path.join(r,f),'.').replace(os.sep,'/')) for r,_,fs in os.walk('.') for f in fs if f!='README.md']; z.close()"

People do not need this zip: every Dixi serves its own at `/_claude/plugin.zip` (Reports → ✦ Build with AI), with
`.mcp.json` pointing to that installation's address (`app/ai/claude-kit.ts`; the Dockerfile copies this folder into the image).
