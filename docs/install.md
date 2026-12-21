# Install

## Requirements
- Docker 24+ and Docker Compose
- 2 vCPU, 4 GB RAM for a small team (more for many live reports)

## Steps
1. `cp .env.example .env` and set `DIXI_SECRET` and `DIXI_BASE_URL`.
2. `docker compose up -d`
3. Open `DIXI_BASE_URL`, create the first admin.
4. Add a connection (use a **read-only** database user).

## HTTPS
Put Dixi behind a reverse proxy (Caddy, Nginx, Traefik) with a TLS certificate.

## Backups
Back up the Postgres database and the `dixi-data` volume daily, and test a restore.
