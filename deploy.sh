#!/usr/bin/env bash
# Auto-deploy hook: invoked by SSH forced-command when GitHub Actions pushes to master.
# Runs the checkout that is CURRENTLY in ~/projects/daylik (the pushed commit).
set -euo pipefail

cd /home/yaroslav/projects/daylik

echo "::group::deploy: git"
git fetch origin master
git reset --hard origin/master
git clean -fd
echo "::group::deploy: compose"
export COMPOSE_PROJECT_NAME=daylik
docker compose up -d --build --remove-orphans
[ "${PRUNE:-1}" != "0" ] && docker image prune -f >/dev/null 2>&1 || true
echo "::group::deploy: verify"
sleep 2
curl -fsS -o /dev/null -w "daylik HTTP %{http_code}\n" http://127.0.0.1:9091/ || echo "daylik not responding yet"
echo "::group::deploy done"