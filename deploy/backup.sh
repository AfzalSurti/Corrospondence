#!/usr/bin/env bash
# Daily backup of the AE Correspondence database and stored files (agreements, attachments).
# Cron (as appuser):  45 2 * * * /var/www/correspondence/deploy/backup.sh >> /var/backups/correspondence/backup.log 2>&1
#
# Database: one compressed dump per day.
# Files: one folder per day made with rsync --link-dest, so unchanged PDFs are hard links
# and take no extra space. Kept for KEEP_DAYS days.
# Copy /var/backups/correspondence off this server too (docs/DEPLOY.md, "Off-server copy").
set -euo pipefail

APP=/var/www/correspondence
SRC=$APP/storage
DEST=/var/backups/correspondence
KEEP_DAYS=14
TODAY=$(date +%F)

mkdir -p "$DEST/files"
DB_URL="$(grep -E '^DATABASE_URL=' "$APP/backend/.env" | cut -d= -f2-)"
# The newest pg_dump installed: it must be at least the database server's version (17).
PG_DUMP="$(ls -1 /usr/lib/postgresql/*/bin/pg_dump 2>/dev/null | sort -V | tail -1)"
"${PG_DUMP:-pg_dump}" "$DB_URL" -Fc -f "$DEST/db-$TODAY.dump"
find "$DEST" -maxdepth 1 -name 'db-*.dump' -mtime +"$KEEP_DAYS" -delete

if [ -d "$SRC/files" ]; then
  LAST="$(ls -1d "$DEST"/files/20* 2>/dev/null | grep -v "$TODAY" | tail -1 || true)"
  rsync -a --delete ${LAST:+--link-dest="$LAST"} "$SRC/files/" "$DEST/files/$TODAY/"
  find "$DEST/files" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +"$KEEP_DAYS" -exec rm -rf {} +
fi
# Settings files (secrets): readable by appuser only.
tar -czf "$DEST/settings-$TODAY.tar.gz" -C "$APP" backend/.env ai-worker/.env
chmod 600 "$DEST/settings-$TODAY.tar.gz" "$DEST/db-$TODAY.dump"
find "$DEST" -maxdepth 1 -name 'settings-*.tar.gz' -mtime +"$KEEP_DAYS" -delete
echo "$(date -Is) backup done: db $(du -h "$DEST/db-$TODAY.dump" | cut -f1), files $(du -sh "$DEST/files" | cut -f1) in total"
