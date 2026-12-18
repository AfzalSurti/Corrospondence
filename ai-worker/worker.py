"""Python worker: takes jobs from the PostgreSQL `jobs` table and does them.

The Node API never calls this program. It only adds rows to `jobs`; this worker
picks them up one at a time, does the work and writes the result back.

Phase 1 handles one job type:
  read_document  -> opens the uploaded PDF and saves its page count.
Phase 2 will add page text, OCR and clause splitting to the same job.

Run:  python worker.py          (keeps running, checks for work every few seconds)
      python worker.py --once   (does all waiting jobs, then stops)
"""

from __future__ import annotations

import argparse
import logging
import os
import signal
import time
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pypdf import PdfReader

log = logging.getLogger("worker")

POLL_SECONDS = 3
MAX_ATTEMPTS = 3
# A job "running" for longer than this is treated as stuck (e.g. the worker was
# killed mid-job) and is tried again.
STUCK_AFTER_MINUTES = 60


def load_env_file(path: Path) -> None:
    """Reads KEY=value lines from .env into the environment (existing values win)."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip())


class Worker:
    def __init__(self, database_url: str, storage_dir: Path):
        self.database_url = database_url
        self.storage_dir = storage_dir
        self.stopping = False
        self.handlers = {"read_document": self.read_document}

    # ---------- Queue ----------

    def claim_job(self, conn: psycopg.Connection) -> dict | None:
        """Takes the oldest waiting job. SKIP LOCKED lets several workers run side by side
        without two of them taking the same job."""
        with conn.transaction():
            # Put stuck jobs back in the queue, or give up on them after MAX_ATTEMPTS.
            conn.execute(
                """UPDATE jobs SET
                     status = CASE WHEN attempts >= %s THEN 'failed' ELSE 'waiting' END,
                     error = CASE WHEN attempts >= %s THEN 'Stopped too many times' ELSE error END,
                     locked_at = NULL, updated_at = now()
                   WHERE status = 'running' AND locked_at < now() - make_interval(mins => %s)""",
                (MAX_ATTEMPTS, MAX_ATTEMPTS, STUCK_AFTER_MINUTES),
            )
            return conn.execute(
                """UPDATE jobs SET status = 'running', attempts = attempts + 1,
                          locked_at = now(), updated_at = now(), error = NULL
                   WHERE id = (SELECT id FROM jobs WHERE status = 'waiting'
                               ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)
                   RETURNING *"""
            ).fetchone()

    def set_progress(self, conn, job_id: int, progress: int, message: str) -> None:
        with conn.transaction():
            conn.execute(
                "UPDATE jobs SET progress = %s, message = %s, updated_at = now() WHERE id = %s",
                (progress, message, job_id),
            )

    def finish(self, conn, job_id: int, message: str) -> None:
        with conn.transaction():
            conn.execute(
                """UPDATE jobs SET status = 'done', progress = 100, message = %s,
                          locked_at = NULL, updated_at = now() WHERE id = %s""",
                (message, job_id),
            )

    def fail(self, conn, job_id: int, error: str) -> None:
        with conn.transaction():
            conn.execute(
                """UPDATE jobs SET status = 'failed', error = %s, locked_at = NULL,
                          updated_at = now() WHERE id = %s""",
                (error[:2000], job_id),
            )

    def run_one(self, conn) -> bool:
        """Does one job. Returns False when the queue is empty."""
        job = self.claim_job(conn)
        if job is None:
            return False
        handler = self.handlers.get(job["type"])
        log.info("Job %s (%s) started", job["id"], job["type"])
        try:
            if handler is None:
                raise ValueError(f"Unknown job type: {job['type']}")
            message = handler(conn, job)
            self.finish(conn, job["id"], message)
            log.info("Job %s done: %s", job["id"], message)
        except Exception as error:  # one bad job must not stop the worker
            log.exception("Job %s failed", job["id"])
            self.fail(conn, job["id"], f"{type(error).__name__}: {error}")
        return True

    def run(self, once: bool = False) -> None:
        with psycopg.connect(self.database_url, row_factory=dict_row, autocommit=True) as conn:
            log.info("Worker started. Waiting for jobs.")
            while not self.stopping:
                did_work = self.run_one(conn)
                if not did_work:
                    if once:
                        break
                    time.sleep(POLL_SECONDS)

    # ---------- Job types ----------

    def read_document(self, conn, job: dict) -> str:
        document_id = int(job["payload"]["document_id"])
        doc = conn.execute(
            "SELECT id, storage_path, file_name FROM documents WHERE id = %s", (document_id,)
        ).fetchone()
        if doc is None:
            return "Document was deleted before it was read"

        path = (self.storage_dir / doc["storage_path"]).resolve()
        # Never read outside the storage folder, whatever the database says.
        if self.storage_dir.resolve() not in path.parents:
            raise ValueError("File path is outside the storage folder")

        self.set_progress(conn, job["id"], 10, "Opening PDF")
        page_count = len(PdfReader(path).pages)

        with conn.transaction():
            conn.execute(
                "UPDATE documents SET page_count = %s WHERE id = %s", (page_count, document_id)
            )
            conn.execute(
                "UPDATE jobs SET payload = payload || %s WHERE id = %s",
                (Jsonb({"page_count": page_count}), job["id"]),
            )
        return f"{page_count} pages found. Reading the text comes in phase 2."


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--once", action="store_true", help="do waiting jobs, then stop")
    args = parser.parse_args()

    load_env_file(Path(__file__).with_name(".env"))
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        raise SystemExit("Missing DATABASE_URL. Copy .env.example to .env and fill it in.")
    storage_dir = Path(os.environ.get("FILE_STORAGE_DIR", "../storage"))
    if not storage_dir.is_absolute():
        storage_dir = (Path(__file__).parent / storage_dir).resolve()

    worker = Worker(database_url, storage_dir)

    def stop(*_):
        log.info("Stopping after the current job…")
        worker.stopping = True

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)
    worker.run(once=args.once)


if __name__ == "__main__":
    main()
