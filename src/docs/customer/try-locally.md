# Trying Dixi on a laptop or a test server

Use this guide to evaluate Dixi before a production installation. It runs the same package as production, on your
own computer, with the address `https://localhost`. For a production installation, follow `install.md`.

| Where | What you need | Time |
|---|---|---|
| **macOS** | Docker Desktop for Mac | 15 min |
| **Windows 10/11** | Docker Desktop for Windows (WSL 2 backend) | 20 min |
| **Linux test server** | Docker Engine + Compose v2; see [Linux test server](#linux-test-server) | 15 min |

Dixi needs about 1 GB of memory inside Docker. Docker Desktop's default (2 GB or more) is enough.

## 1. Install Docker

- **macOS**: install **Docker Desktop for Mac** (choose *Apple Silicon* or *Intel* to match your Mac), start it,
  and wait until it says *Engine running*. On Apple Silicon, Dixi's image runs through Docker's built-in
  x86 emulation, slightly slower than on a server.
- **Windows**: install **Docker Desktop for Windows** with the **WSL 2** option, restart when prompted, and start
  Docker Desktop. Then open the Microsoft Store and install **Ubuntu**, which provides a Linux terminal.
  In Docker Desktop → *Settings → Resources → WSL integration*, turn it on for Ubuntu.
- **Linux**: install Docker Engine and the Compose plugin from docs.docker.com, then `sudo usermod -aG docker $USER`
  and sign out and in again.

Check in a terminal (macOS: *Terminal*; Windows: *Ubuntu*; Linux: any terminal):

```bash
docker compose version
```

## 2. Unpack the package

Copy `dixi-<version>.tar.gz` and `dixi-<version>.tar.gz.sha256` to your computer, then in the terminal:

```bash
# macOS
cd ~/Downloads && shasum -a 256 -c dixi-<version>.tar.gz.sha256
# Windows (Ubuntu terminal) — your Windows Downloads folder is under /mnt/c/Users/<you>/Downloads
mkdir -p ~/dixi && cp /mnt/c/Users/<you>/Downloads/dixi-<version>.tar.gz* ~/dixi/ && cd ~/dixi && sha256sum -c dixi-<version>.tar.gz.sha256
# Linux
sha256sum -c dixi-<version>.tar.gz.sha256

tar xzf dixi-<version>.tar.gz
cd dixi-<version>
```

On Windows, keep the folder **inside Ubuntu** (`~/dixi`), not under `/mnt/c/…`, for much better performance.

## 3. Install for local use

```bash
./install.sh
```

The first run loads the images and creates `.env`. Open it (`nano .env`, or any editor), change these three
lines:

```ini
DIXI_DOMAIN=localhost
ADMIN_EMAILS=admin@example.com
DIXI_BASIC_DOMAIN=example.com
```

and **add** these two (they are not in `.env` yet):

```ini
DIXI_HTTP_PORT=8080
DIXI_HTTPS_PORT=8443
```

The two ports avoid conflicts with anything already using 80/443 on your computer. The installer also mentions
`DIXI_ORG_NAME` and `DIXI_EMAIL_DOMAINS`: for a test, the default values are sufficient. Then run again:

```bash
./install.sh
```

The installer prints the address and the **admin password**. Save the password.

## 4. Open Dixi

Open **https://localhost:8443** in your browser.

- The browser warns that the certificate is not trusted: for `localhost`, Caddy signs its own certificate.
  Choose *Advanced → Proceed to localhost*. This is expected on a local computer; a production installation with its own
  domain obtains a trusted certificate automatically.
- Sign in as `admin` with the printed password.

Suggested first steps: **Reports → + Add report** (upload any HTML file), **Tools → Dashboard Builder**,
**Connections** (connect a Google Sheet, a CSV link or your database), **Share links**.

## 5. Stop, start, remove

```bash
docker compose stop        # stop (data is kept)
docker compose start       # start again
docker compose down -v     # remove Dixi's containers and ALL its data from this computer
```

To remove everything, also delete the images and the folder (it holds `.env` with your secret key, the sign-in
list and any backup you downloaded into it):

```bash
docker image rm dixi:<version> caddy:2.11.9-alpine quay.io/oauth2-proxy/oauth2-proxy:v7.15.6
cd .. && rm -rf dixi-<version>
```

Docker Desktop must be running for Dixi to run. Closing the laptop lid pauses it; scheduled refreshes
run when the computer resumes.

## Linux test server

On a server, do **not** use the ports of section 3 unchanged: `8080`/`8443` would expose Dixi to the whole
network with a self-signed certificate. Bind all ports to `127.0.0.1` and connect through an SSH tunnel.
This also leaves any website already on the server (nginx on 80/443) unaffected. Follow sections 1–3, but in
`.env` set:

```ini
# in .env
DIXI_DOMAIN=localhost
DIXI_HTTP_PORT=127.0.0.1:9680
DIXI_HTTPS_PORT=127.0.0.1:9643
DIXI_APP_PORT=127.0.0.1:9600
DIXI_SSO_PORT=127.0.0.1:9618
COMPOSE_PROJECT_NAME=dixitest
```

```bash
./install.sh                                   # on the server
ssh -N -L 9643:127.0.0.1:9643 user@server      # on your computer, then open https://localhost:9643
```

`COMPOSE_PROJECT_NAME` keeps the test separate from anything else running on the server; `docker compose down -v`
in the test folder removes it completely.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Cannot talk to Docker` | Start Docker Desktop and wait for *Engine running*. On Windows, run the commands in the Ubuntu terminal and check WSL integration is on. |
| `bind: address already in use` | Another program uses the port. Set other values for `DIXI_HTTP_PORT` / `DIXI_HTTPS_PORT` in `.env`, then run `./install.sh` again. |
| `permission denied` running `./install.sh` | `chmod +x install.sh` (the file lost its permission while copying). |
| Page does not load at `https://localhost:8443` | Run `docker compose ps`: both `app` and `caddy` should be *Up*. Then run `docker compose logs --tail 50 caddy`. |
| Very slow on an Apple Silicon Mac | Docker Desktop → *Settings → General*: turn on *Use Rosetta for x86/amd64 emulation*. |
