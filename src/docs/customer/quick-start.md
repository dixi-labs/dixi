# Quick start: try Dixi on your computer

Run Dixi from the source code on GitHub, open a sample report, and see two people get different numbers from one link.

**For** anyone who wants to try Dixi on a Mac, a Windows PC or a Linux computer. **You need** about 15 minutes and 1 GB of free memory. You need no database. For a
server that your team uses, follow [install.md](install.md). To look around without installing anything, open the [live demo](https://usedixi.com/app/).

## 1. Install Docker

Skip this step if `docker compose version` prints a version.

| Your computer | What to install |
|---|---|
| **macOS** | [Docker Desktop](https://docs.docker.com/desktop/) for *Apple Silicon* or *Intel*. Start it and wait for *Engine running*. |
| **Windows 10 / 11** | Docker Desktop with the **WSL 2** option, then **Ubuntu** from the Microsoft Store. In Docker Desktop, turn on *Settings → Resources → WSL integration* for Ubuntu. |
| **Linux** | [Docker Engine](https://docs.docker.com/engine/install/) with the Compose plugin. Then run `sudo usermod -aG docker $USER`, and sign out and in again. |

Type the commands of this guide into *Terminal* on a Mac, and into *Ubuntu* on Windows.

## 2. Start Dixi

```bash
git clone https://github.com/dixi-labs/dixi.git
cd dixi/src
./install.sh --local
```

The first run builds the image, which takes a few minutes. It then creates the account `admin` and prints its password **once**. Save it.

On Windows, keep the folder **inside Ubuntu** (`~/dixi`), not under `/mnt/c/…`: it is much faster.

## 3. Open it

Open <https://localhost:8443>. The browser warns about the certificate, because your computer signed it itself: choose *Advanced → Proceed to localhost*. Then
sign in as `admin`.

![The Library after the first sign-in, with the Get started card](img/first-report-start.png)

## 4. Load the samples

In the **Library**, in the **Get started** card, click **Load samples**. Dixi adds four sample reports of Harbor Lane Market, a fictional
retailer, and a table to explore.

![The sample report Sales by region: filters, four numbers with their change, and a chart](img/report.png)

## 5. Check that it works

- The report **Sales by region** opens and its filters change the numbers.
- **Explore** opens the model *Harbor Lane sales*.
- **Health** in the menu lists nothing that needs attention.

## Stop, start, upgrade, remove

Run these in the folder `dixi/src`:

```bash
docker compose stop        # stop; the data is kept
docker compose start       # start again
git pull && ./install.sh   # upgrade; settings and data are kept
docker compose down -v     # remove Dixi and ALL its data from this computer
```

Read the [release notes](release-notes.md) before an upgrade. To remove the images and the folder as well (it holds `.env` with your secret key):

```bash
docker compose down -v --rmi all
cd ../.. && rm -rf dixi
```

Dixi runs only while Docker runs. When you close the lid of a laptop, it pauses; a refresh that was due runs when the computer wakes up.

## On a Linux test server

On a server, do **not** use these ports unchanged: `8080` and `8443` would expose Dixi to the whole
network with a self-signed certificate. Bind all ports to `127.0.0.1` and connect through an SSH tunnel.
This also leaves any website already on the server (nginx on 80/443) unaffected. Run
`./install.sh` once (it creates `.env` and stops), then in `.env` set:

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
./install.sh                                   # on the server, a second time
ssh -N -L 9643:127.0.0.1:9643 user@server      # on your computer, then open https://localhost:9643
```

`COMPOSE_PROJECT_NAME` keeps the test separate from anything else running on the server; `docker compose down -v`
in the test folder removes it completely.

## Common problems

| Message | What to do |
|---|---|
| `Cannot talk to Docker` | Start Docker Desktop and wait for *Engine running*. On Windows, run the commands in the Ubuntu terminal and check WSL integration is on. |
| `bind: address already in use` | Another program uses the port. Set other values for `DIXI_HTTP_PORT` / `DIXI_HTTPS_PORT` in `.env`, then run `./install.sh` again. |
| `permission denied` running `./install.sh` | `chmod +x install.sh` (the file lost its permission while copying). |
| Page does not load at `https://localhost:8443` | Run `docker compose ps`: both `app` and `caddy` should be *Up*. Then run `docker compose logs --tail 50 caddy`. |

## Next

| To | Read |
|---|---|
| Let an AI write a report, and see row-level security at work | [first-report.md](first-report.md) |
| Bring in your own data | [connect-your-data.md](connect-your-data.md) |
| Install Dixi on a server for your team | [install.md](install.md) |
