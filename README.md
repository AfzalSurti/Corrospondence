# AE Correspondence

A website for Authority's Engineers: create projects, upload the agreements, find the
clause in force (Part I + Part II + corrigenda), and get checked draft reply letters in Word,
with a letter register.

Live: https://corrospondense.geoapp.in (also https://correspondence.200-234-33-215.sslip.io)

- Design: [docs/BACKBONE.md](docs/BACKBONE.md)
- Phase 1 (login, projects, uploads, job queue): [docs/PHASE1.md](docs/PHASE1.md)
- Phases 2–4 (OCR, clauses, changes, AI drafting, Word, register): [docs/PHASE2-4.md](docs/PHASE2-4.md)
- Phase 5 (server, HTTPS, backups, updating): [docs/DEPLOY.md](docs/DEPLOY.md)
- Phase 6 (speed, deadlines, questions, earlier letters): [docs/PHASE6.md](docs/PHASE6.md)
- Phase 7 (letters from Gmail, sending by email): [docs/PHASE7.md](docs/PHASE7.md)
- Phase 8 (instructions before drafting, asking and changing a letter with AI): [docs/PHASE8.md](docs/PHASE8.md)
- Phase 9 (other documents with name and description, used in drafts and answers): [docs/PHASE9.md](docs/PHASE9.md)
- Phase 10 (reference files for a reply, more accurate drafts): [docs/PHASE10.md](docs/PHASE10.md)

## Folders

| Folder | What it is |
|---|---|
| `frontend/` | React website (Vite) |
| `backend/` | Node.js API (Express) |
| `ai-worker/` | Python worker that does the reading jobs |
| `database/migrations/` | Database tables, as SQL files |
| `deploy/` | Server files: services, nginx, backup and update scripts |
| `storage/` | Uploaded PDFs (created automatically, never in Git) |

## Run it on a Windows PC

### 1. Install the tools (once)

```powershell
winget install OpenJS.NodeJS.LTS
```

```powershell
winget install Python.Python.3.13
```

```powershell
winget install PostgreSQL.PostgreSQL.17
```

```powershell
winget install UB-Mannheim.TesseractOCR
```

Tesseract reads scanned pages. Without it, only pages with real text are read.

The PostgreSQL installer asks for a password for the `postgres` user. Keep it safe.
Close and reopen the terminal afterwards so the new commands are found.

### 2. Create the database (once)

Open **SQL Shell (psql)** from the Start menu, log in as `postgres`, then run
(choose your own password instead of `change-me`):

```sql
CREATE USER ae_app WITH PASSWORD 'change-me';
CREATE DATABASE ae_correspondence OWNER ae_app;
```

### 3. Set up the API (once)

```powershell
cd backend
```

```powershell
copy .env.example .env
```

Open `backend\.env` and set `DATABASE_URL` (with your password) and `SESSION_SECRET`.
Make a secret with:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Then:

```powershell
npm install
```

```powershell
npm run migrate
```

```powershell
npm run create-admin -- --email you@yourfirm.com --name "Your Name"
```

### 4. Set up the worker (once)

```powershell
cd ..\ai-worker
```

```powershell
python -m venv .venv
```

```powershell
.venv\Scripts\pip install -r requirements.txt
```

```powershell
copy .env.example .env
```

Put the same `DATABASE_URL` in `ai-worker\.env`, and your OpenRouter key in
`OPENROUTER_API_KEY` for AI drafts.

### 5. Set up the website (once)

```powershell
cd ..\frontend
```

```powershell
npm install
```

### 6. Start everything (every time)

Use three terminals:

```powershell
cd backend; npm run dev
```

```powershell
cd ai-worker; .venv\Scripts\python worker.py
```

```powershell
cd frontend; npm run dev
```

Open http://localhost:5173 and log in with the admin you created.

## Tests

```powershell
cd backend; npm test
```

The tests start their own temporary PostgreSQL. They never touch your real database or files.

```powershell
cd ai-worker; python -m unittest discover tests
```
