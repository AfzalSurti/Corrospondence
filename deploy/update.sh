#!/usr/bin/env bash
# Puts the latest code from GitHub live. Run on the server as appuser:
#   /var/www/correspondence/deploy/update.sh
# Needs sudo only for the two services and this site's nginx settings.
set -euo pipefail
APP=/var/www/correspondence
cd "$APP"

before=$(git rev-parse HEAD:deploy/update.sh)
git pull --ff-only
# This script itself was updated: start again with the new one.
[ "$before" = "$(git rev-parse HEAD:deploy/update.sh)" ] || exec "$APP/deploy/update.sh"
# Phase 7: the key that encrypts Gmail app passwords. Made once, on this server; never printed.
if ! grep -qE '^MAIL_KEY=.+' backend/.env; then
  sed -i '/^MAIL_KEY=/d' backend/.env
  [ -z "$(tail -c1 backend/.env)" ] || echo >> backend/.env
  echo "MAIL_KEY=$(openssl rand -hex 32)" >> backend/.env
  echo "MAIL_KEY added to backend/.env"
fi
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

# Compression for this site. certbot has changed the live nginx file, so only one line is added to it.
# If nginx does not accept the result, the old file is put back and the site goes on as before.
SITE=/etc/nginx/sites-available/correspondence
SNIPPET=/etc/nginx/snippets/ae-speed.conf
if [ -f "$SITE" ] && { ! cmp -s deploy/nginx-speed.conf "$SNIPPET" || ! grep -q ae-speed.conf "$SITE"; }; then
  sudo cp "$SITE" /etc/nginx/ae-correspondence.old
  sudo cp deploy/nginx-speed.conf "$SNIPPET"
  grep -q ae-speed.conf "$SITE" || sudo sed -i '/^ *client_max_body_size/a\    include /etc/nginx/snippets/ae-speed.conf;' "$SITE"
  if sudo nginx -t; then
    sudo systemctl reload nginx
  else
    sudo cp /etc/nginx/ae-correspondence.old "$SITE"
    echo "nginx settings were NOT changed (see the message above); the site goes on without compression" >&2
  fi
fi
sleep 2
curl -fsS http://127.0.0.1:4600/api/health && echo " API is up"
systemctl is-active ae-worker

# Gmail needs these two outgoing connections; some hosting companies block them.
for target in imap.gmail.com:993 smtp.gmail.com:465; do
  if timeout 8 bash -c "</dev/tcp/${target%:*}/${target#*:}" 2>/dev/null; then
    echo "Gmail $target: open"
  else
    echo "Gmail $target: BLOCKED - ask the hosting company to open this outgoing port" >&2
  fi
done
