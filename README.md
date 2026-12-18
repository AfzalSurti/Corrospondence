# AE Correspondence

A website for Authority's Engineers: create projects, upload the agreements, and
(in later phases) get draft letters based on the agreements.

- Design: [docs/BACKBONE.md](docs/BACKBONE.md)
- What phase 1 contains and how it works: [docs/PHASE1.md](docs/PHASE1.md)

## Folders

| Folder | What it is |
|---|---|
| `frontend/` | React website (Vite) |
| `backend/` | Node.js API (Express) |
| `ai-worker/` | Python worker that does the reading jobs |
| `database/migrations/` | Database tables, as SQL files |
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

Put the same `DATABASE_URL` in `ai-worker\.env`.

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
