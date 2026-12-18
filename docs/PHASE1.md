# Phase 1: what was built and how it works

Phase 1 covers build order steps 1–3 in `BACKBONE.md`: database tables, login and
permissions, users, projects, large agreement uploads and the job queue.

## 1. Technology and why

| Part | Technology | Why this one |
|---|---|---|
| Website | React 19 + Vite 7 + React Router 7 | Your choice. Vite gives a fast dev server and a small production build. |
| API | Node.js 22+ with Express 5 | Your choice. Express 5 passes errors from `async` code to the error handler by itself. |
| Database | PostgreSQL 17 | Your choice. Also holds the job queue and login sessions, so no extra software is needed. |
| Worker | Python 3.13, `psycopg` 3, `pypdf` | Python has the best PDF, OCR and AI libraries for phase 2. |
| Passwords | Argon2id (`@node-rs/argon2`) | Current recommended password hash. Ready-built for Windows and Linux. |
| Login sessions | `express-session` + `connect-pg-simple` | Sessions stored in PostgreSQL. Restarting the API logs nobody out, and deactivating a user logs them out at once. |
| Input checks | `zod` | Each request is checked against a written rule before it reaches the database. |
| Security headers | `helmet` | Standard browser protections in one line. |
| Login limit | `express-rate-limit` | Blocks password guessing. |
| Tests | `node:test`, `supertest`, `embedded-postgres` | Tests start a real, temporary PostgreSQL, so they test the real SQL. |

## 2. How a request flows

```text
Browser (React) --/api/...--> Express API --SQL--> PostgreSQL <--SQL-- Python worker
                                   |                                       |
                                   '----- storage/files/<project>/<id>.pdf -'
```

1. React calls `api()` in `frontend/src/api.js`. It adds the header `X-Requested-With: ae-app`.
2. Express (`backend/src/app.js`) checks the header, reads the login cookie and loads the session.
3. `requireLogin` loads the user from the database. Deactivated users are refused.
4. For `/projects/:projectId/...`, `loadProject` checks that the user may open this project.
5. The route checks the input with `zod`, does the work and writes an activity-log line.
6. For a new agreement file, the route adds a `read_document` row to `jobs`. The Python worker takes it from there.

## 3. Database (`database/migrations/001_init.sql`)

All tables from `BACKBONE.md` section 2 are created now, including the letter tables
used in later phases. Additions in phase 1:

| Added | Why |
|---|---|
| `uploads` table | Tracks large files that are still arriving in parts |
| `documents.size_bytes`, `documents.uploaded_by` | Shown on the project page; needed for checks |
| `jobs.message`, `jobs.updated_at` | Lets the website show "767 pages found" and similar |
| `incoming.created_by`, `letters.created_by` | Records who entered each letter |
| `session` table | Login sessions |
| `schema_migrations` table (made by the runner) | Remembers which SQL files have been applied |

Rules built into the database: email unique regardless of capitals; one row per party
type and per date type in a project; the same PDF can't be uploaded twice into one
agreement; money and lengths are exact decimals.

## 4. API functions (`backend/src`)

### Shared parts

| File | Function | What it does |
|---|---|---|
| `config.js` | `config` | Reads all settings from `.env`. Stops at start-up if a required one is missing. |
| `db.js` | `query(sql, params)` | Runs one SQL statement. Values are always passed separately, never pasted into SQL. |
| `db.js` | `transaction(fn)` | Runs several statements so that all are saved or none are. |
| `migrate.js` | `migrate()` | Applies new SQL files from `database/migrations`, each once. |
| `lib/passwords.js` | `hashPassword`, `checkPassword` | Argon2id hashing and checking. |
| `lib/passwords.js` | `dummyCheck` | Takes as long as a real check, so nobody can tell which emails exist. |
| `lib/activity.js` | `logActivity` | Writes who did what, in which project. |
| `lib/errors.js` | `HttpError`, `notFound`, … | Errors that carry the right status code. |
| `middleware/auth.js` | `requireLogin` | Refuses requests without a valid, active login. |
| `middleware/auth.js` | `requireAdmin` | Refuses non-admins. |
| `middleware/auth.js` | `canAccessProject`, `loadProject` | The permission check: admin sees all, a user only member projects, everyone else gets "not found". |
| `middleware/auth.js` | `requireAppHeader` | Refuses change requests sent by other websites. |
| `app.js` | `createApp`, `errorHandler` | Puts everything together; turns errors into short JSON messages. |

### Requests

All paths start with `/api`.

| Request | Who | What it does |
|---|---|---|
| `POST /login` | anyone | Logs in. Gives a new session id each time. |
| `POST /logout` | anyone | Logs out. |
| `GET /me` | logged in | Who am I. |
| `POST /me/password` | logged in | Change own password (needs the current one). |
| `GET /projects` | logged in | Admin: all projects. User: their projects. |
| `POST /projects` | logged in | New project; the creator becomes a member. |
| `GET /projects/:id` | member/admin | Details, parties, dates, agreement files, members. |
| `PATCH /projects/:id` | member/admin | Changes only the fields sent. |
| `DELETE /projects/:id` | admin | Deletes the project, its records and its files. |
| `POST /projects/:id/uploads` | member/admin | Starts an upload (PDF only, size limit checked). |
| `GET /projects/:id/uploads/:uploadId` | member/admin | How much has arrived (to continue after a dropped connection). |
| `PUT /projects/:id/uploads/:uploadId?offset=N` | member/admin | One 8 MB part. Must start exactly where the last part ended. |
| `POST /projects/:id/uploads/:uploadId/complete` | member/admin | Checks it is a real PDF and not a duplicate, stores it, queues `read_document`. |
| `DELETE /projects/:id/uploads/:uploadId` | member/admin | Cancels an upload. |
| `GET /projects/:id/documents/:docId/file` | member/admin | Opens the PDF. |
| `DELETE /projects/:id/documents/:docId` | member/admin | Deletes a file and its waiting job. |
| `GET /projects/:id/jobs`, `/jobs/:jobId` | member/admin | Job status and progress. |
| `GET/POST /admin/users`, `PATCH /admin/users/:id` | admin | Add people, change role, reset password, deactivate. |
| `GET/POST /admin/projects/:id/members`, `DELETE …/members/:userId` | admin | Who can open a project. |
| `GET /admin/activity` | admin | Activity log. |
| `GET /admin/ai-usage` | admin | AI calls and cost (empty until phase 2). |

### Scripts

| Command | What it does |
|---|---|
| `npm run migrate` | Creates or updates the tables. |
| `npm run create-admin -- --email … --name "…"` | Creates the first admin. The password is typed hidden. |
| `npm run dev` | Starts the API and restarts it when code changes. |
| `npm test` | Runs the 25 tests. |

## 5. Large uploads

Files are sent in 8 MB parts (`uploadPdf` in `frontend/src/api.js`, routes in
`backend/src/routes/documents.js`):

- Each part says where it starts. The server writes it at exactly that position and
  refuses a part at the wrong position, so a retried part is never added twice.
- If a part fails, the website waits, asks the server how much arrived and continues from there (up to 5 tries).
- At the end the server checks the size, checks the file really is a PDF, computes a
  SHA-256 fingerprint to catch duplicates, and moves it to `storage/files/<project>/<random id>.pdf`.
  The user's file name is kept only in the database, never used as a path.
- Files are served only through the API after the permission check, never directly.

Tested with your real files: the 155.7 MB Authority Engineer agreement went up in 20
parts and the 29.3 MB contractor Volume I in 4.

## 6. Worker (`ai-worker/worker.py`)

| Function | What it does |
|---|---|
| `Worker.claim_job` | Takes the oldest waiting job with `FOR UPDATE SKIP LOCKED`, so two workers never take the same one. Also puts jobs stuck for 60 minutes back in the queue, up to 3 tries. |
| `Worker.run_one` | Runs one job; records "done" or the error. A failing job never stops the worker. |
| `Worker.run` | Repeats, checking for new jobs every 3 seconds. `--once` stops when the queue is empty. |
| `Worker.read_document` | Phase 1: opens the PDF and saves the page count. Refuses any path outside the storage folder. |
| `load_env_file` | Reads `ai-worker/.env`. |

Tested with your real files: 767 pages (contractor Volume I) and 598 pages (AE agreement), both correct.

## 7. Website pages (`frontend/src/pages`)

| Page | Address | Who |
|---|---|---|
| `LoginPage` | any address, when logged out | everyone |
| `ProjectListPage` | `/` | everyone (admin sees all projects) |
| `ProjectFormPage` | `/projects/new`, `/projects/:id/edit` | everyone; every field optional |
| `ProjectPage` | `/projects/:id` | members and admin: details, upload per agreement, files, people |
| `AdminUsersPage` | `/admin/users` | admin |
| `AdminActivityPage` | `/admin/activity` | admin |
| `AccountPage` | `/account` | everyone: change own password |

The project form holds: project details, contract details, Authority, Contractor, our
firm (name, addresses, emails, contact person, designation), and the LOA, agreement and
commencement dates with reference numbers for both agreements.

## 8. Security in phase 1

- Passwords: Argon2id, at least 10 characters, never stored or logged in plain text.
- Login cookie: HTTP-only, SameSite=Strict, HTTPS-only in production, 12 hours, renewed while in use.
- Failed logins: 10 per 15 minutes per email and address. Successful logins don't count, so an office sharing one internet address isn't blocked.
- Other websites can't send change requests (SameSite cookie plus the required header).
- A user asking for another person's project gets "not found".
- Deactivating a user or resetting their password logs them out everywhere.
- An admin can't remove their own admin rights or deactivate themselves.
- All SQL uses parameters, so typed text can't change a query.
- Unexpected errors show a short message; details go only to the server log.
- Secrets stay in `.env` files, which `.gitignore` keeps out of Git.

## 9. Tests (`backend/test/api.test.js`)

25 tests, all passing: login and lockout, cookie settings, other websites blocked,
password change, empty projects, exact money values, partial edits, form errors,
project privacy between users, admin membership, admin-only requests, activity log,
user management, deactivation, uploads in parts, duplicates, wrong-position parts,
fake PDFs, size and type limits, file privacy, and file deletion.

## 10. Not in phase 1

- Reading page text, OCR, clauses and clause changes (phase 2)
- Emails, AI drafting, Word letters, letter register (phases 3–4)
- Showing job progress live on the project page (comes with phase 2, when jobs take minutes)
- VPS setup: Nginx, HTTPS, backups, running as services (launch phase)
