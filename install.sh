#!/usr/bin/env bash
# =============================================================================
#  CRM installer and manager — no Docker, for Ubuntu 22.04 / 24.04
#
#  Install: curl -fsSL https://raw.githubusercontent.com/AhadDiba/VCRM/main/install.sh | sudo bash
#  Manage:  sudo crm status | update | backup | rollback | reconfigure | restart | logs
#
#  Components: PostgreSQL, Redis, Nginx, a Python venv and the systemd service "crm-backend",
#  plus a free auto-renewing Let's Encrypt certificate (certbot) when a domain is used.
# =============================================================================
set -Eeuo pipefail
umask 022

REPO="${CRM_REPO:-AhadDiba/VCRM}"
REF="${CRM_REF:-main}"
ARCHIVE_URL="${CRM_ARCHIVE_URL:-https://codeload.github.com/${REPO}/tar.gz/${REF}}"
SCRIPT_URL="https://raw.githubusercontent.com/${REPO}/main/install.sh"

BASE=/opt/crm
RELEASES=$BASE/releases
CURRENT=$BASE/current
TOOLS=$BASE/tools
ETC=/etc/crm
ENV_FILE=$ETC/crm.env
DATA=/var/lib/crm
MEDIA=$DATA/media
BACKUPS=/var/backups/crm
ACME_ROOT=/var/www/crm-acme
SSL_DIR=$ETC/ssl
SERVICE=crm-backend
UNIT_FILE=/etc/systemd/system/$SERVICE.service
NGINX_SITE=/etc/nginx/sites-available/crm
NGINX_LINK=/etc/nginx/sites-enabled/crm
NGINX_HEADERS=/etc/nginx/snippets/crm-headers.conf
SELF=/usr/local/bin/crm
KEEP_RELEASES=3
KEEP_BACKUPS="${CRM_KEEP_BACKUPS:-10}"
NODE_MAJOR=22
LOG=/var/log/crm-install.log

# ----------------------------------------------------------------- User interface

if [ -t 1 ]; then B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; N=$'\e[0m'; else B=; G=; Y=; R=; N=; fi
say()  { printf '\n%s==>%s %s\n' "$B" "$N" "$*"; }
ok()   { printf '%s✔%s %s\n' "$G" "$N" "$*"; }
warn() { printf '%s⚠ %s%s\n' "$Y" "$*" "$N" >&2; }
fail() { printf '\n%s✖ %s%s\n' "$R" "$*" "$N" >&2; exit 1; }

on_error() {
  local code=$? line=$1
  printf '\n%s✖ Error at line %s (exit code %s).%s\n' "$R" "$line" "$code" "$N" >&2
  printf 'Full details are in %s. Send its last 40 lines to support:\n  sudo tail -n 40 %s\n' "$LOG" "$LOG" >&2
  exit "$code"
}
trap 'on_error $LINENO' ERR
trap 'allow_service_start 2>/dev/null || true' EXIT

# Answers are read from the terminal, even when the script runs as "curl | sudo bash"
HAS_TTY=0
if [ -z "${CRM_NONINTERACTIVE:-}" ] && { : </dev/tty; } 2>/dev/null; then HAS_TTY=1; fi

ask() {  # ask "prompt" "default" → value in REPLY
  local prompt="$1" default="${2:-}"
  if [ "$HAS_TTY" = 1 ]; then
    if [ -n "$default" ]; then printf '%s [%s]: ' "$prompt" "$default" >/dev/tty; else printf '%s: ' "$prompt" >/dev/tty; fi
    IFS= read -r REPLY </dev/tty || REPLY=""
  else
    REPLY=""
  fi
  REPLY="${REPLY:-$default}"
}

ask_yes_no() {  # ask_yes_no "prompt" y|n → 0 for yes
  local default="$2" hint
  if [ "$default" = y ]; then hint="Y/n"; else hint="y/N"; fi
  while true; do
    ask "$1 ($hint)" ""
    case "${REPLY:-$default}" in
      [yY]|[yY][eE][sS]) return 0 ;;
      [nN]|[nN][oO]) return 1 ;;
      *) printf 'Please answer y or n.\n' >/dev/tty ;;
    esac
  done
}

ask_secret() {
  if [ "$HAS_TTY" = 1 ]; then
    printf '%s: ' "$1" >/dev/tty
    IFS= read -rs REPLY </dev/tty || REPLY=""
    printf '\n' >/dev/tty
  else
    REPLY=""
  fi
}

run() {  # run a command, logging its output; on failure show the end of the output
  printf '\n$ %s\n' "$*" >>"$LOG"
  if ! "$@" >>"$LOG" 2>&1; then
    printf '%s--- end of output ---%s\n' "$R" "$N" >&2
    tail -n 25 "$LOG" >&2
    return 1
  fi
}

rand() { openssl rand -base64 96 | tr -dc 'A-Za-z0-9' | head -c "${1:-32}"; }

env_get() { if [ -f "$ENV_FILE" ]; then grep -E "^$1=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true; fi; }
env_set() {
  if grep -qE "^$1=" "$ENV_FILE" 2>/dev/null; then
    local escaped
    escaped=$(printf '%s' "$2" | sed 's/[&|\\]/\\&/g')
    sed -i "s|^$1=.*|$1=${escaped}|" "$ENV_FILE"
  else
    printf '%s=%s\n' "$1" "$2" >>"$ENV_FILE"
  fi
}

port_busy() { ss -Hltn "sport = :$1" 2>/dev/null | grep -q . ; }
port_owner_is_nginx() { ss -Hltnp "sport = :$1" 2>/dev/null | grep -q nginx; }
has_ipv6() { [ -s /proc/net/if_inet6 ]; }
server_ips() { hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+\.' | grep -v '^127\.' || true; }
installed() { [ -f "$ENV_FILE" ] && [ -L "$CURRENT" ]; }

require_root() { [ "$(id -u)" -eq 0 ] || fail "This command must be run with sudo."; }

check_os() {
  [ -r /etc/os-release ] || fail "Cannot detect the operating system."
  # shellcheck disable=SC1091
  . /etc/os-release
  case "${ID:-}:${VERSION_ID:-}" in
    ubuntu:22.04|ubuntu:24.04) ;;
    ubuntu:*|debian:*) warn "$PRETTY_NAME is not officially supported; Ubuntu 22.04 or 24.04 is recommended. Continuing." ;;
    *) fail "This installer is for Ubuntu (this system: ${PRETTY_NAME:-unknown}). On Windows, run it inside Ubuntu on WSL." ;;
  esac
  if [ ! -d /run/systemd/system ]; then
    if grep -qi microsoft /proc/version 2>/dev/null; then
      fail "systemd is not enabled in WSL. In Ubuntu run:
  printf '[boot]\\nsystemd=true\\n' | sudo tee /etc/wsl.conf
Then run 'wsl --shutdown' in Windows PowerShell, reopen Ubuntu and run the installer again."
    fi
    fail "systemd is not running on this system; CRM requires it."
  fi
}

# ----------------------------------------------------------------- Network questions

valid_domain() { [[ "$1" =~ ^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$ ]]; }
valid_port() { [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ]; }

ask_port() {  # ask_port "prompt" default → PORT_ANSWER
  local prompt="$1" default="$2"
  while true; do
    ask "$prompt" "$default"
    if ! valid_port "$REPLY"; then
      warn "The port must be a number between 1 and 65535."
    elif [ "$REPLY" = "$(env_get BACKEND_PORT)" ]; then
      warn "Port $REPLY is used internally by CRM; choose another port."
    elif port_busy "$REPLY" && ! port_owner_is_nginx "$REPLY"; then
      warn "Port $REPLY is already used by another program:"
      ss -Hltnp "sport = :$REPLY" 2>/dev/null | head -n 3 >&2 || true
    else
      PORT_ANSWER="$REPLY"
      return
    fi
    [ "$HAS_TTY" = 1 ] || fail "Port $REPLY cannot be used. Set another one with CRM_PORT or CRM_HTTPS_PORT."
  done
}

ask_network() {
  local ips
  ips=$(server_ips | paste -sd ' ' -)
  say "Access settings"
  if [ -n "${CRM_DOMAIN:-}" ]; then
    MODE=domain
  elif [ "$HAS_TTY" = 1 ]; then
    printf 'With a domain (e.g. crm.company.ir), CRM runs on HTTPS with a free, trusted certificate.\n' >/dev/tty
    printf 'Without a domain, CRM runs over HTTP on the server IP (%s) and the port you choose.\n' "${ips:-unknown}" >/dev/tty
    if ask_yes_no "Do you want to use a domain?" n; then MODE=domain; else MODE=ip; fi
  else
    MODE=ip
  fi

  if [ "$MODE" = domain ]; then
    while true; do
      ask "Domain" "${CRM_DOMAIN:-$(env_get CRM_DOMAIN)}"
      DOMAIN=$(printf '%s' "$REPLY" | tr '[:upper:]' '[:lower:]' | sed -E 's#^https?://##; s#/.*##')
      valid_domain "$DOMAIN" && break
      warn "Invalid domain: '$DOMAIN'"
      [ "$HAS_TTY" = 1 ] || fail "CRM_DOMAIN is invalid."
    done
    ask_port "HTTPS port" "${CRM_HTTPS_PORT:-$(env_get CRM_HTTPS_PORT | grep . || echo 443)}"
    HTTPS_PORT=$PORT_ANSWER
    HTTP_PORT=80
    if port_busy 80 && ! port_owner_is_nginx 80; then
      warn "Port 80 is busy; Let's Encrypt needs it. If issuing fails, a temporary certificate is used."
    fi
    ask "Email for certificate expiry notices (optional)" "${CRM_EMAIL:-$(env_get CRM_ACME_EMAIL)}"
    EMAIL="$REPLY"
  else
    DOMAIN=""
    EMAIL=""
    HTTPS_PORT=""
    ask_port "Port" "${CRM_PORT:-$(env_get CRM_HTTP_PORT | grep . || echo 80)}"
    HTTP_PORT=$PORT_ANSWER
  fi
}

public_url() {
  local host port
  if [ "$(env_get CRM_MODE)" = domain ]; then
    host=$(env_get CRM_DOMAIN); port=$(env_get CRM_HTTPS_PORT)
    if [ "$port" = 443 ]; then echo "https://$host"; else echo "https://$host:$port"; fi
  else
    host=$(server_ips | head -n1); port=$(env_get CRM_HTTP_PORT)
    if [ "$port" = 80 ]; then echo "http://${host:-SERVER_IP}"; else echo "http://${host:-SERVER_IP}:$port"; fi
  fi
}

apply_network_env() {
  env_set CRM_MODE "$MODE"
  env_set CRM_DOMAIN "$DOMAIN"
  env_set CRM_HTTP_PORT "$HTTP_PORT"
  env_set CRM_HTTPS_PORT "$HTTPS_PORT"
  env_set CRM_ACME_EMAIL "$EMAIL"
  if [ "$MODE" = domain ]; then
    local origin="https://$DOMAIN"
    [ "$HTTPS_PORT" = 443 ] || origin="$origin:$HTTPS_PORT"
    env_set DJANGO_ALLOWED_HOSTS "$DOMAIN,localhost"
    env_set DJANGO_CSRF_TRUSTED_ORIGINS "$origin"
    env_set COOKIE_SECURE true
    env_set ENABLE_HSTS true
  else
    # Without a domain CRM answers on any server IP; Nginx is the only entry point and Django listens on 127.0.0.1 only
    env_set DJANGO_ALLOWED_HOSTS "*"
    env_set DJANGO_CSRF_TRUSTED_ORIGINS ""
    env_set COOKIE_SECURE false
    env_set ENABLE_HSTS false
  fi
}

# ----------------------------------------------------------------- Prerequisites

remove_default_site() {
  # The stock Nginx site on port 80 (and [::]:80, which fails on servers without IPv6) conflicts with CRM
  if [ -e /etc/nginx/sites-enabled/default ]; then rm -f /etc/nginx/sites-enabled/default; fi
}

POLICY_RC=/usr/sbin/policy-rc.d
POLICY_CREATED=0
allow_service_start() { if [ "$POLICY_CREATED" = 1 ]; then rm -f "$POLICY_RC"; POLICY_CREATED=0; fi; }

install_packages() {
  say "Installing prerequisites (PostgreSQL, Redis, Nginx, Python)"
  export DEBIAN_FRONTEND=noninteractive
  local pkgs=(python3 python3-venv python3-pip postgresql redis-server nginx curl ca-certificates openssl tar xz-utils iproute2)
  if [ "${MODE:-$(env_get CRM_MODE)}" = domain ]; then pkgs+=(certbot); fi
  remove_default_site
  # Nginx must not auto-start before the CRM config is ready (port 80 may be busy)
  if [ ! -e "$POLICY_RC" ]; then
    printf '#!/bin/sh\nexit 101\n' >"$POLICY_RC"
    chmod 755 "$POLICY_RC"
    POLICY_CREATED=1
  fi
  run dpkg --configure -a || true
  run apt-get update -y
  run apt-get install -y --no-install-recommends "${pkgs[@]}"
  allow_service_start
  remove_default_site
  run systemctl enable --now postgresql redis-server
  run systemctl enable nginx
  ok "Prerequisites installed."
}

registry_tarball() {  # registry_tarball PACKAGE MAJOR DEST — latest MAJOR release from the npm registry into DEST
  local registry="${npm_config_registry:-https://registry.npmjs.org}" meta url
  meta=$(curl -fsSL --retry 2 "${registry%/}/$1" 2>>"$LOG") || return 1
  url=$(printf '%s' "$meta" | python3 -c '
import json, sys
d = json.load(sys.stdin)
major = sys.argv[1]
versions = [v for v in d["versions"] if v.split(".")[0] == major and "-" not in v]
best = max(versions, key=lambda v: tuple(int(x) for x in v.split(".")))
print(d["versions"][best]["dist"]["tarball"])' "$2") || return 1
  curl -fsSL --retry 2 "$url" 2>>"$LOG" | tar -xz -C "$3" --strip-components=1
}

node_major() { "$1" -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/' || echo 0; }

ensure_node() {
  local candidate arch node_arch tarball sums
  for candidate in "$TOOLS/node/bin/node" "$(command -v node || true)"; do
    if [ -n "$candidate" ] && [ -x "$candidate" ] && [ "$(node_major "$candidate")" -ge 20 ] && [ -x "$(dirname "$candidate")/npm" ]; then
      NODE_BIN=$(dirname "$candidate"); return
    fi
  done
  say "Downloading Node.js $NODE_MAJOR (only used to build the web UI)"
  arch=$(uname -m)
  case "$arch" in x86_64) node_arch=x64 ;; aarch64|arm64) node_arch=arm64 ;; *) fail "CPU architecture $arch is not supported." ;; esac
  mkdir -p "$TOOLS"
  sums=$(curl -fsSL --retry 2 "https://nodejs.org/dist/latest-v$NODE_MAJOR.x/SHASUMS256.txt" 2>>"$LOG" || true)
  tarball=$(printf '%s\n' "$sums" | awk '{print $2}' | grep -E "^node-v[0-9.]+-linux-$node_arch\.tar\.xz$" | head -n1 || true)
  if [ -n "$tarball" ] && curl -fsSL --retry 2 "https://nodejs.org/dist/latest-v$NODE_MAJOR.x/$tarball" -o "$TOOLS/$tarball" 2>>"$LOG" \
     && (cd "$TOOLS" && printf '%s\n' "$sums" | grep " $tarball\$" | sha256sum -c --quiet -); then
    rm -rf "$TOOLS/node" && mkdir -p "$TOOLS/node"
    tar -xJf "$TOOLS/$tarball" -C "$TOOLS/node" --strip-components=1
    rm -f "$TOOLS/$tarball"
  else
    # nodejs.org unreachable: take Node and npm from the npm registry (or the npm_config_registry mirror)
    warn "nodejs.org is unreachable; downloading Node from the npm registry instead."
    rm -rf "$TOOLS/node" && mkdir -p "$TOOLS/node/lib/node_modules/npm"
    registry_tarball "node-linux-$node_arch" "$NODE_MAJOR" "$TOOLS/node" || fail "The npm registry is unreachable too; cannot download Node.js."
    registry_tarball npm 10 "$TOOLS/node/lib/node_modules/npm" || fail "Cannot download npm."
    ln -sf ../lib/node_modules/npm/bin/npm-cli.js "$TOOLS/node/bin/npm"
  fi
  [ "$(node_major "$TOOLS/node/bin/node")" -ge 20 ] || fail "Node.js installation failed."
  [ -x "$TOOLS/node/bin/npm" ] || fail "npm was not found next to Node.js."
  NODE_BIN="$TOOLS/node/bin"
  ok "Node.js $("$NODE_BIN/node" -v) is ready."
}

ensure_user() {
  id crm >/dev/null 2>&1 || run useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin crm
  mkdir -p "$BASE" "$RELEASES" "$ETC"
  install -d -m 750 -o crm -g crm "$DATA" "$MEDIA"
  install -d -m 700 "$BACKUPS" "$SSL_DIR"
}

# ----------------------------------------------------------------- Source and build

fetch_source() {  # fetch_source DIR → source in DIR and the archive in DIR/.source.tar.gz
  local dir="$1"
  rm -rf "$RELEASES"/new-* 2>/dev/null || true   # leftovers of an interrupted run
  say "Downloading source from github.com/$REPO ($REF)"
  mkdir -p "$dir"
  curl -fsSL --retry 3 "$ARCHIVE_URL" -o "$dir.tgz" 2>>"$LOG" \
    || fail "Cannot download the source. If the GitHub repository is private, make it public."
  tar -xzf "$dir.tgz" -C "$dir" --strip-components=1
  mv "$dir.tgz" "$dir/.source.tar.gz"
  [ -f "$dir/backend/manage.py" ] && [ -f "$dir/VERSION" ] || fail "The downloaded archive is not a valid CRM release."
  ok "Version $(cat "$dir/VERSION") downloaded."
}

build_release() {  # build_release DIR — any failing step stops the build (even inside if)
  local dir="$1"
  say "Building version $(cat "$dir/VERSION") (the running version keeps working meanwhile)"
  run python3 -m venv "$dir/.venv" || return 1
  run "$dir/.venv/bin/pip" install --upgrade pip || return 1
  run "$dir/.venv/bin/pip" install -r "$dir/backend/requirements/base.txt" || return 1
  run "$dir/.venv/bin/python" -m compileall -q "$dir/backend" || return 1
  ok "Backend is ready."
  ensure_node
  (export PATH="$NODE_BIN:$PATH" && cd "$dir/frontend" && run npm ci --no-audit --no-fund && run npm run build) || return 1
  [ -f "$dir/frontend/dist/index.html" ] || { warn "Building the web UI failed."; return 1; }
  rm -rf "$dir/frontend/node_modules"
  chown -R root:root "$dir"
  chmod -R go-w,a+rX "$dir"
  ok "Web UI built."
}

switch_current() {  # atomically switch the current
  ln -sfn "$1" "$CURRENT.tmp"
  mv -Tf "$CURRENT.tmp" "$CURRENT"
}

manage() {  # run manage.py as the crm user with the server settings
  (
    set -a
    # shellcheck disable=SC1090
    . "$ENV_FILE"
    set +a
    export PYTHONDONTWRITEBYTECODE=1
    cd "$CURRENT/backend"
    runuser -u crm -- "$CURRENT/.venv/bin/python" manage.py "$@"
  )
}

prune_releases() {
  local current keep rel
  current=$(readlink -f "$CURRENT")
  keep=$(find "$RELEASES" -mindepth 1 -maxdepth 1 -type d | sort | tail -n "$KEEP_RELEASES")
  for rel in $(find "$RELEASES" -mindepth 1 -maxdepth 1 -type d | sort); do
    [ "$rel" = "$current" ] && continue
    printf '%s\n' "$keep" | grep -qx "$rel" && continue
    rm -rf "$rel"
  done
}

# ----------------------------------------------------------------- Database

pg() { runuser -u postgres -- psql -v ON_ERROR_STOP=1 -qtAX "$@"; }

setup_database() {
  local pass
  pass=$(env_get POSTGRES_PASSWORD)
  if [ -z "$(pg -c "SELECT 1 FROM pg_roles WHERE rolname='crm'")" ]; then
    pg -c "CREATE ROLE crm LOGIN PASSWORD '$pass'"
  else
    pg -c "ALTER ROLE crm LOGIN PASSWORD '$pass'"
  fi
  if [ -z "$(pg -c "SELECT 1 FROM pg_database WHERE datname='crm'")" ]; then
    pg -c "CREATE DATABASE crm OWNER crm ENCODING 'UTF8' TEMPLATE template0"
  fi
  ok "Database is ready."
}

restore_database() {  # restore_database DUMP
  [ -s "$1" ] || fail "Database backup file not found: $1"
  pg -c "DROP DATABASE IF EXISTS crm WITH (FORCE)"
  pg -c "CREATE DATABASE crm OWNER crm ENCODING 'UTF8' TEMPLATE template0"
  runuser -u postgres -- pg_restore -d crm --no-owner --role=crm --exit-on-error <"$1"
}

# ----------------------------------------------------------------- systemd and Nginx

write_unit() {
  cat >"$UNIT_FILE" <<EOF
[Unit]
Description=CRM backend (Django + Uvicorn)
After=network.target postgresql.service redis-server.service
Wants=postgresql.service redis-server.service

[Service]
Type=simple
User=crm
Group=crm
EnvironmentFile=$ENV_FILE
Environment=PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WorkingDirectory=$CURRENT/backend
ExecStart=$CURRENT/.venv/bin/python -m uvicorn config.asgi:application --host 127.0.0.1 --port \${BACKEND_PORT} --workers \${BACKEND_WORKERS} --proxy-headers --forwarded-allow-ips 127.0.0.1
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$DATA

[Install]
WantedBy=multi-user.target
EOF
  run systemctl daemon-reload
  run systemctl enable "$SERVICE"
}

self_signed_cert() {
  [ -s "$SSL_DIR/selfsigned.crt" ] && return
  run openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
    -keyout "$SSL_DIR/selfsigned.key" -out "$SSL_DIR/selfsigned.crt" -subj "/CN=${1:-crm}"
  chmod 600 "$SSL_DIR/selfsigned.key"
}

write_nginx() {  # write_nginx [cert key]
  local backend mode domain http_port https_port v6 cert key redirect app
  backend=$(env_get BACKEND_PORT)
  mode=$(env_get CRM_MODE)
  domain=$(env_get CRM_DOMAIN)
  http_port=$(env_get CRM_HTTP_PORT)
  https_port=$(env_get CRM_HTTPS_PORT)
  v6=0; if has_ipv6; then v6=1; fi
  cert="${1:-$SSL_DIR/selfsigned.crt}"
  key="${2:-$SSL_DIR/selfsigned.key}"
  mkdir -p /etc/nginx/snippets "$ACME_ROOT"

  cat >"$NGINX_HEADERS" <<'EOF'
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
add_header Content-Security-Policy "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'none'" always;
EOF
  if [ "$mode" = domain ]; then
    echo 'add_header Strict-Transport-Security "max-age=15552000" always;' >>"$NGINX_HEADERS"
  fi

  app=$(cat <<EOF
    server_tokens off;
    client_max_body_size 25m;
    root $CURRENT/frontend/dist;
    index index.html;
    include $NGINX_HEADERS;

    gzip on;
    gzip_types text/css application/javascript application/json image/svg+xml;

    location /api/ {
        proxy_pass http://127.0.0.1:$backend;
        proxy_set_header Host \$http_host;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 120s;
    }

    location /ws/ {
        proxy_pass http://127.0.0.1:$backend;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$http_host;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 1h;
    }

    location = /manifest.webmanifest {
        include $NGINX_HEADERS;
        types { }
        default_type application/manifest+json;
        add_header Cache-Control "no-cache";
    }

    location = /sw.js {
        include $NGINX_HEADERS;
        add_header Cache-Control "no-cache, no-store";
    }

    location /assets/ {
        include $NGINX_HEADERS;
        add_header Cache-Control "public, max-age=31536000, immutable";
        try_files \$uri =404;
    }

    location / {
        include $NGINX_HEADERS;
        add_header Cache-Control "no-cache";
        try_files \$uri /index.html;
    }
EOF
)

  {
    echo "# Generated by the CRM installer — use 'sudo crm reconfigure' to change it."
    if [ "$mode" = domain ]; then
      if [ "$https_port" = 443 ]; then redirect="https://\$host\$request_uri"; else redirect="https://\$host:$https_port\$request_uri"; fi
      echo "server {"
      echo "    listen 80;"
      if [ $v6 = 1 ]; then echo "    listen [::]:80;"; fi
      echo "    server_name $domain;"
      echo "    location /.well-known/acme-challenge/ { root $ACME_ROOT; }"
      echo "    location / { return 301 $redirect; }"
      echo "}"
      echo
      echo "server {"
      echo "    listen $https_port ssl http2;"
      if [ $v6 = 1 ]; then echo "    listen [::]:$https_port ssl http2;"; fi
      echo "    server_name $domain;"
      echo "    ssl_certificate $cert;"
      echo "    ssl_certificate_key $key;"
      echo "    ssl_protocols TLSv1.2 TLSv1.3;"
      echo "    ssl_session_cache shared:crm:10m;"
      echo "$app"
      echo "}"
    else
      echo "server {"
      echo "    listen $http_port default_server;"
      if [ $v6 = 1 ]; then echo "    listen [::]:$http_port default_server;"; fi
      echo "    server_name _;"
      echo "$app"
      echo "}"
    fi
  } >"$NGINX_SITE"

  ln -sfn "$NGINX_SITE" "$NGINX_LINK"
  remove_default_site
  run nginx -t
  run systemctl reload-or-restart nginx
}

obtain_certificate() {
  local domain email args
  domain=$(env_get CRM_DOMAIN)
  email=$(env_get CRM_ACME_EMAIL)
  if [ -s "/etc/letsencrypt/live/$domain/fullchain.pem" ]; then
    write_nginx "/etc/letsencrypt/live/$domain/fullchain.pem" "/etc/letsencrypt/live/$domain/privkey.pem"
    ok "Using the existing Let's Encrypt certificate for $domain."
    return
  fi
  # Start with a temporary certificate so Nginx can answer the Let's Encrypt challenge
  self_signed_cert "$domain"
  write_nginx
  say "Requesting a free Let's Encrypt certificate for $domain"
  args=(certonly --webroot -w "$ACME_ROOT" -d "$domain" --non-interactive --agree-tos --deploy-hook "systemctl reload nginx")
  if [ -n "$email" ]; then args+=(--email "$email"); else args+=(--register-unsafely-without-email); fi
  printf '\n$ certbot %s\n' "${args[*]}" >>"$LOG"
  if certbot "${args[@]}" >>"$LOG" 2>&1; then
    write_nginx "/etc/letsencrypt/live/$domain/fullchain.pem" "/etc/letsencrypt/live/$domain/privkey.pem"
    ok "Certificate issued; it renews automatically."
  else
    warn "Could not get a certificate (usually: the domain's DNS record does not point to this server, or port 80 is closed to the internet)."
    warn "Running with a temporary self-signed certificate for now; browsers will show a warning. After fixing it, run: sudo crm reconfigure"
  fi
}

configure_web() {
  if [ "$(env_get CRM_MODE)" = domain ]; then obtain_certificate; else write_nginx; fi
}

# ----------------------------------------------------------------- Health

health_ok() {
  local port body
  port=$(env_get BACKEND_PORT)
  for _ in $(seq 1 "${1:-60}"); do
    body=$(curl -fsS --max-time 3 "http://127.0.0.1:$port/api/v1/health" 2>/dev/null || true)
    if printf '%s' "$body" | grep -q '"status":"ok"'; then return 0; fi
    sleep 1
  done
  return 1
}

public_health_ok() {
  local domain port
  if [ "$(env_get CRM_MODE)" = domain ]; then
    domain=$(env_get CRM_DOMAIN); port=$(env_get CRM_HTTPS_PORT)
    curl -fsSk --max-time 5 --resolve "$domain:$port:127.0.0.1" "https://$domain:$port/api/v1/health" 2>/dev/null | grep -q '"status":"ok"'
  else
    port=$(env_get CRM_HTTP_PORT)
    curl -fsS --max-time 5 "http://127.0.0.1:$port/api/v1/health" 2>/dev/null | grep -q '"status":"ok"'
  fi
}

# ----------------------------------------------------------------- Backup

make_backup() {  # make_backup LABEL → backup path in BACKUP_DIR
  local version stamp
  version=$(cat "$CURRENT/VERSION" 2>/dev/null || echo unknown)
  stamp=$(date +%Y%m%d-%H%M%S)
  BACKUP_DIR="$BACKUPS/${stamp}_v${version}_$1"
  mkdir -p "$BACKUP_DIR"
  chmod 700 "$BACKUP_DIR"
  if ! runuser -u postgres -- pg_dump -Fc crm >"$BACKUP_DIR/db.dump" || [ ! -s "$BACKUP_DIR/db.dump" ]; then
    rm -rf "$BACKUP_DIR"
    fail "Database backup failed; nothing was changed."
  fi
  tar -czf "$BACKUP_DIR/media.tgz" -C "$MEDIA" .
  cp -a "$ENV_FILE" "$BACKUP_DIR/crm.env"
  if [ -f "$CURRENT/.source.tar.gz" ]; then cp "$CURRENT/.source.tar.gz" "$BACKUP_DIR/source.tar.gz"; fi
  basename "$(readlink -f "$CURRENT")" >"$BACKUP_DIR/release"
  echo "$version" >"$BACKUP_DIR/VERSION"
  (cd "$BACKUP_DIR" && sha256sum db.dump media.tgz >SHA256SUMS)
  find "$BACKUPS" -mindepth 1 -maxdepth 1 -type d -name '20*' | sort | head -n -"$KEEP_BACKUPS" | xargs -r rm -rf
}

# ----------------------------------------------------------------- Commands

install_self() {
  if [ -n "${1:-}" ] && [ -f "$1" ]; then install -m 755 "$1" "$SELF"; fi
}

new_release_dir() { echo "$RELEASES/$(cat "$1/VERSION")-$(date +%Y%m%d%H%M%S)"; }

cmd_install() {
  local first rel final backend_port
  check_os
  printf '\n%sCRM installation%s\n' "$B" "$N"
  printf 'Full install log: %s\n' "$LOG"
  ask_network

  say "Administrator account"
  ask "Admin username" "${CRM_ADMIN_USERNAME:-admin}"
  ADMIN_USER="$REPLY"
  ADMIN_PASS="${CRM_ADMIN_PASSWORD:-}"
  GENERATED=0
  if [ -z "$ADMIN_PASS" ] && [ "$HAS_TTY" = 1 ]; then
    while true; do
      ask_secret "Admin password (at least 10 characters; leave empty to generate one)"
      [ -z "$REPLY" ] && break
      if [ "${#REPLY}" -lt 10 ]; then warn "The password must be at least 10 characters."; continue; fi
      first="$REPLY"
      ask_secret "Repeat the password"
      if [ "$REPLY" = "$first" ]; then ADMIN_PASS="$first"; break; fi
      warn "The passwords do not match."
    done
  fi
  if [ -z "$ADMIN_PASS" ]; then ADMIN_PASS="$(rand 16)"; GENERATED=1; fi

  printf '\n%sSummary:%s\n' "$B" "$N"
  if [ "$MODE" = domain ]; then
    printf '  Address: https://%s%s  (free Let'"'"'s Encrypt certificate)\n' "$DOMAIN" "$([ "$HTTPS_PORT" = 443 ] || echo ":$HTTPS_PORT")"
  else
    printf '  Address: http://%s%s\n' "$(server_ips | head -n1)" "$([ "$HTTP_PORT" = 80 ] || echo ":$HTTP_PORT")"
  fi
  printf '  Admin: %s\n  Install path: %s\n' "$ADMIN_USER" "$BASE"
  if [ "$HAS_TTY" = 1 ] && [ -z "${CRM_YES:-}" ]; then
    ask_yes_no "Start the installation?" y || fail "Installation cancelled."
  fi

  install_packages
  ensure_user

  if [ ! -f "$ENV_FILE" ]; then
    backend_port=8000
    while port_busy "$backend_port" || [ "$backend_port" = "${HTTP_PORT:-}" ] || [ "$backend_port" = "${HTTPS_PORT:-}" ]; do
      backend_port=$((backend_port + 1))
    done
    umask 027
    cat >"$ENV_FILE" <<EOF
# CRM settings — generated by the installer. After changing: sudo crm restart
DJANGO_SETTINGS_MODULE=config.settings.prod
DJANGO_SECRET_KEY=$(rand 64)
POSTGRES_DB=crm
POSTGRES_USER=crm
POSTGRES_PASSWORD=$(rand 32)
POSTGRES_HOST=127.0.0.1
POSTGRES_PORT=5432
REDIS_URL=redis://127.0.0.1:6379/0
MEDIA_ROOT=$MEDIA
BACKEND_PORT=$backend_port
BACKEND_WORKERS=3
FILE_UPLOAD_MAX_MB=20
LOG_LEVEL=INFO
CRM_VERSION=
EOF
    umask 022
  fi
  chown root:crm "$ENV_FILE"
  chmod 640 "$ENV_FILE"
  apply_network_env

  rel="$RELEASES/new-$$"
  rm -rf "$rel"
  fetch_source "$rel"
  build_release "$rel" || fail "Build failed."
  final=$(new_release_dir "$rel")
  mv "$rel" "$final"
  env_set CRM_VERSION "$(cat "$final/VERSION")"

  setup_database
  switch_current "$final"
  say "Preparing the database"
  run manage migrate --noinput
  CRM_ADMIN_USERNAME="$ADMIN_USER" CRM_ADMIN_PASSWORD="$ADMIN_PASS" run manage bootstrap
  ok "Tables, roles and the admin account are ready."

  say "Starting services"
  write_unit
  run systemctl restart "$SERVICE"
  if ! health_ok 60; then
    journalctl -u "$SERVICE" -n 30 --no-pager >&2 || true
    fail "The backend service did not start."
  fi
  configure_web
  public_health_ok || warn "CRM is running but the check through Nginx failed. See 'sudo crm status'."
  install_self "$final/install.sh"
  prune_releases

  printf '\n%s✅ CRM %s installed.%s\n\n' "$G" "$(env_get CRM_VERSION)" "$N"
  printf '  Address:   %s\n' "$(public_url)"
  printf '  Username:  %s\n' "$ADMIN_USER"
  if [ "$GENERATED" = 1 ]; then
    printf '  Password:  %s%s%s\n' "$B" "$ADMIN_PASS" "$N"
    printf '  %sThis password is shown only once. Change it from the profile page after logging in.%s\n' "$Y" "$N"
  fi
  printf '\n  Manage: sudo crm status | update | backup | rollback | reconfigure | restart | logs\n\n'
}

cmd_update() {
  installed || fail "CRM is not installed. To install: curl -fsSL $SCRIPT_URL | sudo bash"
  local tmp new_version old_version prev final
  old_version=$(cat "$CURRENT/VERSION" 2>/dev/null || echo unknown)
  tmp="$RELEASES/new-$$"
  rm -rf "$tmp"
  fetch_source "$tmp"
  new_version=$(cat "$tmp/VERSION")
  if [ "$new_version" = "$old_version" ] && [ -z "${CRM_FORCE:-}" ]; then
    rm -rf "$tmp"
    install_self "$CURRENT/install.sh"
    ok "The latest version ($old_version) is already installed. To reinstall: sudo CRM_FORCE=1 crm update"
    return
  fi
  say "Updating $old_version → $new_version"
  install_packages
  if ! build_release "$tmp"; then
    rm -rf "$tmp"
    fail "Building the new version failed. The running system was not changed."
  fi
  final=$(new_release_dir "$tmp")
  mv "$tmp" "$final"

  say "Full backup before updating"
  make_backup "before-$new_version"
  ok "Backup: $BACKUP_DIR"

  prev=$(readlink -f "$CURRENT")
  say "Switching to the new version and running migrations"
  run systemctl stop "$SERVICE"
  switch_current "$final"
  env_set CRM_VERSION "$new_version"
  if run manage migrate --noinput && run manage bootstrap && write_unit && run systemctl start "$SERVICE" && health_ok 60; then
    configure_web
    install_self "$final/install.sh"
    prune_releases
    printf '\n%s✅ Updated to version %s.%s\n' "$G" "$new_version" "$N"
    printf 'Backup taken before the update: %s\n' "$BACKUP_DIR"
    return
  fi

  warn "The new version did not start cleanly; rolling back automatically to $old_version ..."
  { tail -n 80 "$LOG"; echo "--- journal ---"; journalctl -u "$SERVICE" -n 60 --no-pager; } >"$BACKUP_DIR/failed-update.log" 2>&1 || true
  systemctl stop "$SERVICE" || true
  switch_current "$prev"
  env_set CRM_VERSION "$old_version"
  restore_database "$BACKUP_DIR/db.dump"
  write_unit
  systemctl start "$SERVICE"
  if health_ok 60; then
    rm -rf "$final"
    fail "The update failed; the system was rolled back to $old_version and is healthy. Error log: $BACKUP_DIR/failed-update.log"
  fi
  fail "The automatic rollback did not come up either. Send the output of 'sudo crm status' and 'sudo crm logs' to support."
}

cmd_backup() {
  installed || fail "CRM is not installed."
  say "Backing up version $(cat "$CURRENT/VERSION")"
  make_backup manual
  ok "Backup saved to $BACKUP_DIR."
  ls -lh "$BACKUP_DIR"
}

cmd_rollback() {
  installed || fail "CRM is not installed."
  local target="${1:-}" release dir
  if [ -z "$target" ]; then
    printf 'Available backups (newest last):\n'
    find "$BACKUPS" -mindepth 1 -maxdepth 1 -type d -name '20*' | sort
    printf '\nTo roll back: sudo crm rollback <one of the folders above>\n'
    return
  fi
  target=$(readlink -f "$target")
  [ -s "$target/db.dump" ] || fail "$target is not a complete backup."
  (cd "$target" && sha256sum --quiet -c SHA256SUMS) || fail "The backup is corrupted (SHA256 mismatch)."
  printf 'Rolling back to version %s from backup %s\n' "$(cat "$target/VERSION")" "$target"
  printf 'All changes made after this backup will be lost.\n'
  if [ -z "${CRM_YES:-}" ]; then
    [ "$HAS_TTY" = 1 ] || fail "Set CRM_YES=1 to run without a prompt."
    ask "Type yes to continue" ""
    [ "$REPLY" = yes ] || fail "Cancelled. Nothing was changed."
  fi

  say "Safety backup of the current state"
  make_backup before-rollback
  ok "Safety backup: $BACKUP_DIR"

  release=$(cat "$target/release" 2>/dev/null || true)
  dir="$RELEASES/$release"
  if [ -z "$release" ] || [ ! -f "$dir/frontend/dist/index.html" ]; then
    [ -s "$target/source.tar.gz" ] || fail "The source code for this backup is not available."
    say "Rebuilding version $(cat "$target/VERSION") from the source stored in the backup"
    dir="$RELEASES/$(cat "$target/VERSION")-$(date +%Y%m%d%H%M%S)"
    mkdir -p "$dir"
    tar -xzf "$target/source.tar.gz" -C "$dir" --strip-components=1
    cp "$target/source.tar.gz" "$dir/.source.tar.gz"
    build_release "$dir" || fail "Rebuilding the backup version failed; nothing was changed."
  fi

  say "Restoring code, database and files"
  run systemctl stop "$SERVICE"
  switch_current "$dir"
  env_set CRM_VERSION "$(cat "$dir/VERSION")"
  restore_database "$target/db.dump"
  tar -xzf "$target/media.tgz" -C "$MEDIA"
  chown -R crm:crm "$MEDIA"
  write_unit
  run systemctl start "$SERVICE"
  health_ok 60 || fail "The system did not come up after the rollback. Safety backup: $BACKUP_DIR"
  install_self "$dir/install.sh"
  ok "Rolled back to version $(cat "$dir/VERSION")."
}

cmd_reconfigure() {
  installed || fail "CRM is not installed."
  ask_network
  if [ "$MODE" = domain ] && ! command -v certbot >/dev/null; then
    run apt-get install -y --no-install-recommends certbot
  fi
  apply_network_env
  configure_web
  run systemctl restart "$SERVICE"
  health_ok 60 || fail "The service did not start after the change. See 'sudo crm logs'."
  ok "Settings applied. Address: $(public_url)"
}

cmd_status() {
  installed || fail "CRM is not installed."
  local s
  printf '%sCRM version %s%s — %s\n\n' "$B" "$(cat "$CURRENT/VERSION")" "$N" "$(public_url)"
  for s in "$SERVICE" nginx postgresql redis-server; do
    if systemctl is-active --quiet "$s"; then printf '  %s✔%s %s\n' "$G" "$N" "$s"; else printf '  %s✖%s %s\n' "$R" "$N" "$s"; fi
  done
  printf '\n'
  if health_ok 3 && public_health_ok; then ok "CRM is healthy."; else warn "CRM is not responding normally. See 'sudo crm logs'."; fi
  printf '\nBackups: %s (%s)\n' "$BACKUPS" "$(find "$BACKUPS" -mindepth 1 -maxdepth 1 -type d -name '20*' | wc -l)"
}

usage() {
  cat <<EOF
Usage: sudo crm <command>

  status        Service status and the CRM address
  update        Update to the latest GitHub version (with backup and automatic rollback)
  backup        Manual backup (database, files, settings)
  rollback [B]  List backups, or roll back to backup B
  reconfigure   Change the domain or port
  restart       Restart CRM
  logs [-f]     Show CRM logs
EOF
}

main() {
  local cmd="${1:-}"
  if [ $# -gt 0 ]; then shift; fi
  case "$cmd" in
    help|-h|--help) usage; return ;;
  esac
  require_root
  touch "$LOG"
  chmod 600 "$LOG"
  case "$cmd" in
    ""|install) if installed; then cmd_update; else cmd_install; fi ;;
    update) cmd_update ;;
    backup) cmd_backup ;;
    rollback) cmd_rollback "$@" ;;
    reconfigure) cmd_reconfigure ;;
    status) cmd_status ;;
    restart)
      run systemctl restart "$SERVICE"
      run systemctl reload nginx
      if health_ok 60; then ok "CRM restarted."; else fail "CRM did not start. See 'sudo crm logs'."; fi ;;
    logs) if [ "${1:-}" = -f ]; then journalctl -u "$SERVICE" -f; else journalctl -u "$SERVICE" -n 100 --no-pager; fi ;;
    *) usage; exit 1 ;;
  esac
}

main "$@"
