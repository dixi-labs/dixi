# Install

Dixi runs as Docker containers: the app, Caddy (HTTPS and sign-in) and, optionally, oauth2-proxy (single sign-on).
The installer lives in `src/`.

## Requirements
- Docker 24+ with Docker Compose v2, and `bash` (Linux, macOS, or Windows with WSL / Git Bash)
- 1 vCPU and 2 GB RAM for a small team (more for many live reports)

## Try it on your computer

```bash
git clone --branch v1.11.0 https://github.com/dixi-labs/dixi.git
cd dixi/src
./install.sh --local
```

The first run downloads the image of this release (or builds it, which takes a few minutes), creates `.env` with random secrets, creates the account `admin`
and prints its password **once**. Open <https://localhost:8443>, accept the browser's warning about the
self-signed certificate, sign in, then use *Getting started → Load samples* to add four sample reports.

## Install on a server
1. Point a domain name at the server and open ports 80 and 443.
2. `cd dixi/src && ./install.sh` — the first run creates `.env` and stops.
3. Edit `.env`: at least `DIXI_DOMAIN`, `DIXI_ORG_NAME`, `DIXI_EMAIL_DOMAINS`, `ADMIN_EMAILS`, `DIXI_BASIC_DOMAIN`.
4. `./install.sh` again — it builds, starts Dixi, and prints the address and the `admin` password.
5. Add a connection (use a **read-only** database user).

Sign-in with name and password is the default; single sign-on (Entra ID, Google, Okta, any OIDC provider) works through
oauth2-proxy. The full guide — people and sign-in, public addresses, your own reverse proxy, upgrade, backup, security
checklist — is [src/docs/customer/install.md](../src/docs/customer/install.md).

## Upgrade
Read the [release notes](../src/docs/customer/release-notes.md), then `git fetch --tags`, `git checkout v<new version>` and `./install.sh` again. Your settings (`.env`) and data (the `dixi-data` volume) are kept.

## Backups
Dixi saves its whole data folder every night (Settings → Backups). Copy the backups off the server and test a restore.
