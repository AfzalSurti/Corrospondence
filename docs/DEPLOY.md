# Phase 5: running on the VPS

The site runs on the shared Ubuntu 24.04 VPS (`200.234.33.215`) next to the other apps.

| Item | Value |
|---|---|
| Address | https://corrospondense.geoapp.in (backup name: https://correspondence.200-234-33-215.sslip.io) |
| Code | `/var/www/correspondence` (a clone of the GitHub repository) |
| Stored files | `/var/www/correspondence/storage` |
| Settings | `backend/.env`, `ai-worker/.env` (owner-only, never in Git) |
| API | systemd `ae-api`, Node on `127.0.0.1:4600` |
| Worker | systemd `ae-worker`, Python venv in `ai-worker/.venv`, Tesseract 5 |
| Database | PostgreSQL 17 cluster (port 5433), database `ae_correspondence` |
| Web server | nginx site `correspondence`, HTTPS by Let's Encrypt (certbot renews it) |
| Backups | `/var/backups/correspondence`, daily at 02:45 (cron of `appuser`) |

`sslip.io` turns the IP address into a name, so HTTPS works without a DNS change.

## Putting a new version live

Push to GitHub, then on the server as `appuser`:

```bash
/var/www/correspondence/deploy/update.sh
```

It pulls, installs packages, applies new database migrations, builds the website, turns on compression for
this nginx site (the old file is kept as `/etc/nginx/ae-correspondence.old`) and restarts
both services. A reading job in progress continues after the restart.

The first run after Phase 7 also adds `MAIL_KEY` to `backend/.env`. It encrypts the Gmail app passwords:
keep it. If it is lost or changed, every Gmail account must be connected again. At the end the script
says whether the server can reach Gmail (ports 993 and 465).

## Using your own domain (e.g. correspondence.geoapp.in)

1. In the DNS of geoapp.in (Hostinger), add an **A record**: `correspondence` → `200.234.33.215`.
2. On the server, add the name to `server_name` in `/etc/nginx/sites-available/correspondence`,
   then run `sudo certbot --nginx -d correspondence.geoapp.in --redirect`.

## Logs and status

```bash
systemctl status ae-api ae-worker
journalctl -u ae-worker -f        # reading and drafting jobs
journalctl -u ae-api -n 100
tail /var/backups/correspondence/backup.log
```

## Backups and restore

`deploy/backup.sh` writes each day: a database dump, a hard-linked copy of all stored files
(unchanged PDFs take no extra space) and the settings files. 14 days are kept.

**Off-server copy:** backups on the same VPS do not protect against losing the VPS. Copy
`/var/backups/correspondence` elsewhere regularly, e.g. with `rclone` to Google Drive or with
`rsync` to another machine.

Restore the database (stop the services first):

```bash
pg_restore --clean --if-exists -d "$DATABASE_URL" /var/backups/correspondence/db-YYYY-MM-DD.dump
rsync -a /var/backups/correspondence/files/YYYY-MM-DD/ /var/www/correspondence/storage/files/
```

## First-time setup (already done; for a new server)

```bash
sudo apt-get install -y tesseract-ocr tesseract-ocr-eng python3-venv rsync nginx certbot python3-certbot-nginx
sudo -u postgres psql -p 5433 -c "CREATE DATABASE ae_correspondence OWNER appuser"
sudo mkdir -p /var/www/correspondence /var/backups/correspondence
sudo chown appuser:appuser /var/www/correspondence /var/backups/correspondence
git clone https://github.com/AfzalSurti/Corrospondence.git /var/www/correspondence
# write backend/.env and ai-worker/.env from the .env.example files (chmod 600), then:
cd /var/www/correspondence/ai-worker && python3 -m venv .venv
cd /var/www/correspondence && deploy/update.sh       # installs, migrates, builds
sudo cp deploy/ae-api.service deploy/ae-worker.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now ae-api ae-worker
sudo cp deploy/nginx.conf /etc/nginx/sites-available/correspondence
sudo ln -s /etc/nginx/sites-available/correspondence /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d <name> --redirect
(crontab -l; echo "45 2 * * * /var/www/correspondence/deploy/backup.sh >> /var/backups/correspondence/backup.log 2>&1") | crontab -
cd backend && npm run create-admin -- --email you@firm.com --name "Your Name"
```

## Security on the server

- The API listens on 127.0.0.1 only; nginx is the only public entry. The worker and
  PostgreSQL are not reachable from the internet (the firewall allows only 22, 80, 443, 8787).
- HTTPS only; the login cookie is `Secure`, `HttpOnly`, `SameSite=Strict`.
- Settings files and backups are readable by `appuser` only.
