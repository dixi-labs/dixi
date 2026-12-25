#!/usr/bin/env bash
# Dixi installer — run from this folder (src/ of the repository):
#
#   ./install.sh --local   Try Dixi on this computer: creates .env with random secrets and local settings
#                          (https://localhost:8443), creates the first account, builds and starts everything.
#   ./install.sh           Server install. 1st run creates .env (random secrets); edit it (DIXI_DOMAIN …);
#                          2nd run creates the first account, builds and starts Dixi.
#
# Safe to run again at any time (after editing .env, or to upgrade after `git pull`).
# Runs on Linux, macOS (Docker Desktop; the built-in bash 3.2 is enough) and Windows in WSL or Git Bash.
set -euo pipefail
cd "$(dirname "$0")"

LOCAL=0
case "${1:-}" in
  --local) LOCAL=1 ;;
  "") ;;
  *) echo "Usage: ./install.sh [--local]" >&2; exit 1 ;;
esac

say()  { printf '\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\033[31mError:\033[0m %s\n' "$*" >&2; exit 1; }
rand() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
val()  { grep -E "^$1=" .env | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true; }
# «sed -i.bak» works with GNU sed (Linux, WSL, Git Bash) and BSD sed (macOS); a bare «sed -i» fails on macOS.
setv() { if grep -qE "^$1=" .env; then sed -i.bak "s|^$1=.*|$1=$2|" .env && rm -f .env.bak; else printf '%s=%s\n' "$1" "$2" >> .env; fi; }

VER="$(grep -m1 '"version"' app/package.json | sed -E 's/.*"version"[^"]*"([^"]+)".*/\1/')"
command -v docker >/dev/null || fail "Docker is not installed. See docs/customer/install.md → Requirements."
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is missing (the «docker compose» command)."
docker info >/dev/null 2>&1 || fail "Cannot talk to Docker. Start Docker Desktop (macOS / Windows); on Linux run as root or add your user to the «docker» group."

# 1. Settings ──────────────────────────────────────────────────────────────
if [ ! -f .env ]; then
  cp .env.example .env
  chmod 600 .env
  setv DIXI_SECRET_KEY "$(rand)"
  setv DIXI_PROXY_SECRET "$(rand)"
  say "Created .env with random secrets."
  if [ "$LOCAL" = 1 ]; then
    setv DIXI_DOMAIN localhost
    setv DIXI_ORG_NAME "Local test"
    setv DIXI_EMAIL_DOMAINS example.com
    setv ADMIN_EMAILS admin@example.com
    setv DIXI_BASIC_DOMAIN example.com
    setv DIXI_HTTP_PORT 8080
    setv DIXI_HTTPS_PORT 8443
  else
    echo "Now open .env and set at least: DIXI_DOMAIN, DIXI_ORG_NAME, DIXI_EMAIL_DOMAINS, ADMIN_EMAILS, DIXI_BASIC_DOMAIN."
    echo "Then run ./install.sh again."
    exit 0
  fi
fi
DOMAIN="$(val DIXI_DOMAIN)"
{ [ -n "$DOMAIN" ] && [ "$DOMAIN" != "dixi.example.com" ]; } || fail "Set DIXI_DOMAIN in .env to your own domain first (or run ./install.sh --local on a fresh checkout)."
[ -n "$(val DIXI_SECRET_KEY)" ] || setv DIXI_SECRET_KEY "$(rand)"
[ -n "$(val DIXI_PROXY_SECRET)" ] || setv DIXI_PROXY_SECRET "$(rand)"
setv DIXI_VERSION "$VER"
# Docker Compose names the containers and the data volume after the PROJECT (the folder name by default).
# Pin it so that moving or renaming the folder never starts Dixi on an EMPTY data volume.
[ -n "$(val COMPOSE_PROJECT_NAME)" ] || setv COMPOSE_PROJECT_NAME dixi

# The sign-in proxies get only their own settings, never the whole .env (encryption key, connection secrets):
# oauth2-proxy reads deploy/oauth2-proxy.env = the OAUTH2_PROXY_* lines of .env, refreshed on every run.
( umask 077; grep -E '^OAUTH2_PROXY_[A-Z0-9_]+=' .env > deploy/oauth2-proxy.env || true )

# 2. First account (basic sign-in) ───────────────────────────────────────────────────────
touch deploy/users.caddy && chmod 600 deploy/users.caddy
# The app (user «node», uid 1000) reads the names in it to sign out people removed from it; caddy reads it as root.
chown 1000:1000 deploy/users.caddy 2>/dev/null || true
AUTH="$(val DIXI_AUTH)"; AUTH="${AUTH:-basic}"
if [ "$AUTH" = "basic" ] && ! grep -qE '^[^#[:space:]]+[[:space:]]+\$2' deploy/users.caddy; then
  PW="$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 16)"
  # tr -d '\r': on Windows (Git Bash) docker output may end lines with CR, which Caddy would read as part of the hash.
  HASH="$(docker run --rm caddy:2.11.9-alpine caddy hash-password --plaintext "$PW" | tr -d '\r')"
  [ -n "$HASH" ] || fail "Could not create the password hash (is the Docker image caddy:2.11.9-alpine reachable?)."
  printf 'admin %s\n' "$HASH" >> deploy/users.caddy
  BASIC="$(val DIXI_BASIC_DOMAIN)"
  ADMINS="$(val ADMIN_EMAILS)"
  if [ -n "$BASIC" ] && ! printf '%s' "$ADMINS" | grep -qi "admin@$BASIC"; then
    setv ADMIN_EMAILS "${ADMINS:+$ADMINS,}admin@$BASIC"
  fi
  CREATED=1
fi

# 3. Build and start ─────────────────────────────────────────────────────────
# On an unchanged checkout of a release (git checkout v$VER) the published image is the same code: use it instead of building.
# Anything else, or no access to the registry: build here. DIXI_BUILD=1 always builds.
IMAGE="ghcr.io/dixi-labs/dixi:$VER"
if [ "${DIXI_BUILD:-0}" != 1 ] && [ "$(git describe --tags --exact-match 2>/dev/null || true)" = "v$VER" ] \
   && [ -z "$(git status --porcelain -- . 2>/dev/null)" ] && docker pull "$IMAGE" 2>/dev/null; then
  docker tag "$IMAGE" "dixi:$VER"
  say "Starting Dixi $VER …"
  docker compose up -d --no-build --remove-orphans
else
  say "Building and starting Dixi $VER (the first build takes a few minutes) …"
  docker compose up -d --build --remove-orphans
fi
OK=""
for _ in $(seq 1 60); do
  if docker compose exec -T app node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    OK=1; break
  fi
  sleep 2
done
[ "$OK" = 1 ] || fail "Dixi did not become healthy. See: docker compose logs app"

HP="$(val DIXI_HTTPS_PORT)"; HP="${HP##*:}"
if [ -n "$HP" ] && [ "$HP" != "443" ]; then URL="https://$DOMAIN:$HP/"; else URL="https://$DOMAIN/"; fi
say "Dixi is running: $URL"
if [ "$DOMAIN" = "localhost" ]; then
  echo "(On localhost Caddy signs its own certificate: the browser warns once — choose «Advanced → Proceed».)"
fi
if [ "${CREATED:-}" = 1 ]; then
  echo
  say "First account — save it now, it is not shown again:"
  echo "  user:     admin"
  echo "  password: $PW"
  echo "Add more people in deploy/users.caddy (see docs/customer/install.md → People and sign-in)."
fi
echo
echo "Next: Getting started → «Load samples» adds four sample reports with fictional data (Harbor Lane Market)."
