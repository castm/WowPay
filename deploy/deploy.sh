#!/usr/bin/env bash
# =============================================================================
# deploy.sh - install, build and reload WoPay processes on the shared server.
#
# Used by GitHub Actions (after the workflow rsyncs the checkout into APP_DIR
# and writes APP_DIR/.env from GitHub Secrets).
#
# Design notes:
#   - Only reloads wopay-web / wopay-worker; the PM2 daemon is shared with
#     other projects (Travel), so never use `pm2 kill`.
#   - Deployments across all projects share /tmp/www-deploy.lock so PM2
#     operations never overlap.
#   - APP_DIR/.env, data/ and logs/ are runtime state and are never touched by
#     the sync or this script.
# =============================================================================
set -euo pipefail

APP_DIR="${APP_DIR:-/var/www/wopay}"
PM2_APPS="wopay-web,wopay-worker"
DEPLOY_LOCK_FILE="${DEPLOY_LOCK_FILE:-/tmp/www-deploy.lock}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3100/wopay/login}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-30}"
HEALTH_INTERVAL="${HEALTH_INTERVAL:-2}"

log() {
  printf '\033[1;32m[deploy]\033[0m %s\n' "$*"
}

fail() {
  printf '\033[1;31m[deploy]\033[0m ERROR: %s\n' "$*" >&2
  exit 1
}

if ! command -v node >/dev/null 2>&1; then
  fail "node not found in PATH"
fi
NODE_MAJOR="$(node --version | sed -E 's/^v([0-9]+).*/\1/')"
if [[ "${NODE_MAJOR}" -lt 22 ]]; then
  fail "Node.js >= 22.13 is required (found $(node --version)). WoPay uses built-in node:sqlite."
fi

if ! command -v pnpm >/dev/null 2>&1; then
  fail "pnpm not found in PATH. Install once on the server: sudo npm install -g pnpm"
fi

if ! command -v pm2 >/dev/null 2>&1; then
  fail "pm2 not found in PATH. Install once on the server: sudo npm install -g pm2"
fi

cd "${APP_DIR}"

if [[ ! -f "${APP_DIR}/.env" ]]; then
  fail "${APP_DIR}/.env is missing. It is generated from GitHub Secrets by the deploy workflow."
fi
chmod 600 "${APP_DIR}/.env" || true

mkdir -p "${APP_DIR}/data" "${APP_DIR}/logs"

# Serialize PM2 changes across all apps on this server (Travel + WoPay).
exec 9>"${DEPLOY_LOCK_FILE}" || fail "Cannot open deploy lock ${DEPLOY_LOCK_FILE}"
flock -w 600 9 || fail "Timed out waiting for deploy lock ${DEPLOY_LOCK_FILE}"

log "Installing dependencies (pnpm install --frozen-lockfile) ..."
# Worker runs via tsx, which lives in devDependencies: always install dev deps.
pnpm install --frozen-lockfile --prod=false

log "Building production bundle (pnpm build) ..."
pnpm build

log "Reloading PM2 apps (${PM2_APPS}) ..."
pm2 startOrReload ecosystem.config.cjs --only "${PM2_APPS}" --update-env
pm2 save

log "Health check (${HEALTH_URL}), waiting up to ${HEALTH_TIMEOUT}s ..."
ELAPSED=0
HTTP_CODE="000"
while [[ "${ELAPSED}" -lt "${HEALTH_TIMEOUT}" ]]; do
  HTTP_CODE=$(curl -s -o /dev/null -w '%{http_code}' "${HEALTH_URL}" || true)
  if [[ "${HTTP_CODE}" =~ ^[23] ]]; then
    break
  fi
  sleep "${HEALTH_INTERVAL}"
  ELAPSED=$(( ELAPSED + HEALTH_INTERVAL ))
done

if [[ "${HTTP_CODE}" =~ ^[23] ]]; then
  log "OK - WoPay responded with HTTP ${HTTP_CODE} after ${ELAPSED}s"
else
  fail "Health check failed: HTTP ${HTTP_CODE} after ${HEALTH_TIMEOUT}s. Check: pm2 logs wopay-web"
fi

log "Deploy complete."
