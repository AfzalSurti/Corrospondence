#!/usr/bin/env bash
# Puts the latest code from GitHub live. Run on the server as appuser:
#   /var/www/correspondence/deploy/update.sh
# Needs sudo only for the two services (their settings and restarting them).
set -euo pipefail
APP=/var/www/correspondence
cd "$APP"

git pull --ff-only
(cd backend && npm ci --omit=dev && node --env-file=.env src/migrate.js)
(cd ai-worker && .venv/bin/pip install -q -r requirements.txt)
(cd frontend && npm ci && npm run build)

for service in ae-api ae-worker; do
  if ! cmp -s "deploy/$service.service" "/etc/systemd/system/$service.service"; then
    sudo cp --backup=numbered "deploy/$service.service" /etc/systemd/system/
    sudo systemctl daemon-reload
  fi
done
sudo systemctl restart ae-api
# The worker finishes its current page first, then picks the job up again after restart.
sudo systemctl restart ae-worker
sleep 2
curl -fsS http://127.0.0.1:4600/api/health && echo " API is up"
systemctl is-active ae-worker
