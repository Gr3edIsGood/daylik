#!/usr/bin/env bash
# Auto-deploy hook: invoked by SSH forced-command when GitHub Actions pushes to master.
# Runs the checkout that is CURRENTLY in ~/projects/daylik (the pushed commit).
set -euo pipefail

cd /home/yaroslav/projects/daylik

echo "::group::deploy: git"
git fetch origin master
git reset --hard origin/master
git clean -fd
echo "::group::deploy: env"
# nuxt-auth-utils 0.6 seals sessions with NUXT_APP_SECRET (it replaced
# NUXT_SESSION_PASSWORD; docker-compose.yml falls back to the old name).
# Without either every sign-in fails, so stop here and keep the running
# container instead of shipping a build that can't log anyone in.
if ! grep -Eq '^(NUXT_APP_SECRET|NUXT_SESSION_PASSWORD)=.{32,}$' .env; then
  echo "NUXT_APP_SECRET (32+ characters) is missing in $(pwd)/.env — add it: openssl rand -base64 32" >&2
  exit 1
fi
if ! grep -Eq '^NUXT_APP_SECRET=' .env; then
  echo "warning: using legacy NUXT_SESSION_PASSWORD; add NUXT_APP_SECRET to .env" >&2
fi
echo "::group::deploy: compose"
export COMPOSE_PROJECT_NAME=daylik
docker compose up -d --build --remove-orphans
[ "${PRUNE:-1}" != "0" ] && docker image prune -f >/dev/null 2>&1 || true
echo "::group::deploy: verify"
sleep 2
curl -fsS -o /dev/null -w "daylik HTTP %{http_code}\n" http://127.0.0.1:9091/ || echo "daylik not responding yet"
echo "::group::deploy done"