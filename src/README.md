# Dixi source

| Path | What it is |
|---|---|
| `app/` | The Dixi server (Node.js, TypeScript; `npm run build` writes the JavaScript that runs to `build/`): publishing, data periods, scheduler, connectors, semantic layer, row-level security, MCP server, Builder, share links, e-mail and Telegram delivery. Tests in `app/test/` (`npm test`). |
| `integrations/claude-plugin/` | Claude plugin: the Dixi MCP server declaration and the skills for building reports. |
| `samples/` | Sample reports with fictional data («Harbor Lane Market»), loaded from Getting started. |
| `i18n/` | Source string catalogs; translations live in `app/i18n/`. |
| `brand/` | Dixi logo and theme. The name and logo are trademarks, see [TRADEMARK.md](../TRADEMARK.md). |
| `deploy/` | Caddy configuration for basic sign-in and SSO (oauth2-proxy). |
| `docs/customer/` | Setup and user guides, also served inside Dixi at `help/<name>`. |
| `Dockerfile`, `docker-compose.yml`, `.env.example` | Container image and a compose file with Caddy (HTTPS) and optional oauth2-proxy. |
