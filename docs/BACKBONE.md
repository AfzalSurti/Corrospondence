# Backbone design

Status: all build order steps are built and running on the VPS. Phase 1 (steps 1–3): `docs/PHASE1.md`.
Phases 2–4 (steps 4–7): `docs/PHASE2-4.md`. Phase 5, launch: `docs/DEPLOY.md`.

## 1. Parts and their limits

| Part | Does | Never does |
|---|---|---|
| React (`frontend/`) | Screens | Holds keys or decides permissions |
| Node.js API (`backend/`) | Login, permissions, projects, uploads, letters, Word files | Calls the AI or runs OCR |
| PostgreSQL | All data, clause search, job queue | Stores PDF or Word files |
| Python worker (`ai-worker/`) | OCR, clause splitting, clause lookup, AI calls | Faces the internet |
| File storage (private folder on the VPS) | PDF and Word files | Is served directly by the web server |

Node and Python never call each other. Node adds a row to `jobs`, Python picks it up and writes the result back to PostgreSQL.

## 2. Database

Every table has `id` and `created_at`. Project details may all be empty.

### People and projects
- **users**: name, email (unique), password_hash, role (`admin` / `user`), is_active
- **projects**: code, name, name_of_work, nh_no, chainage_from, chainage_to, length_km, state, contract_type, contract_price, construction_months, defect_liability_months, retention_percent, created_by
- **project_members**: project_id, user_id (unique together)
- **parties**: project_id, type (`authority` / `contractor` / `ae_firm`), name, addresses, email, contact_person, designation
- **project_dates**: project_id, agreement_type, kind (`loa` / `agreement` / `commencement`), date, reference_no

### Agreements
- **agreements**: project_id, type (`client_ae` / `client_contractor`), title
- **documents**: agreement_id, volume_no, file_name, storage_path, sha256, page_count, status (`uploaded` / `reading` / `ready` / `failed`)
- **pages**: document_id, page_no, text, method (`pdf_text` / `ocr`), ocr_confidence
- **clauses**: agreement_id, document_id, source (`agreement` / `loa` / `part_2` / `part_1` / `corrigendum` / `schedule` / `other`), source_date, clause_no, title, text, page_from, page_to, search_index
- **clause_changes**: old_clause_id (empty if newly added), new_clause_id, change_type (`replace` / `add_to` / `delete` / `new`), status (`suggested` / `confirmed` / `rejected`), confirmed_by

### Letters
- **incoming**: project_id, from_party, subject, body, reference_no, letter_date, received_date
- **attachments**: incoming_id, file_name, storage_path, text
- **letters**: project_id, incoming_id (may be empty), to_party, letter_no, letter_date, subject, status (`draft` / `approved` / `issued`)
- **letter_versions**: letter_id, version_no, body, created_by, made_by_ai
- **letter_clauses**: letter_version_id, clause_id, quoted_text, quote_matches
- **letter_references**: letter_id, order_no, reference_text

### System
- **jobs**: type, project_id, payload, status (`waiting` / `running` / `done` / `failed`), progress, attempts, error, locked_at
- **activity_log**: user_id, project_id, action, details
- **ai_usage**: project_id, user_id, job_id, model, tokens_in, tokens_out, cost

`letter_no` is unique inside a project and is given only when the letter is issued. Money uses exact decimal numbers.

## 3. Permissions

One check in Node runs before every project request:

1. Not logged in: refuse.
2. Admin: allow.
3. User is in `project_members` for this project: allow.
4. Otherwise: answer "not found".

Clauses, files, letters and jobs are always reached through their project, so the same check covers them.

## 4. Reading an agreement

1. Node receives the PDF in parts, checks it and saves it under a random name.
2. Node adds a `read_document` job.
3. Python reads each page and uses OCR where there is little real text. Repeated digital-signature text is removed first, because it makes scanned pages look readable.
4. Each page is saved as it finishes, so a stopped job continues from where it was.
5. Python splits pages into clauses, using numbering rules first and AI only where the rules fail.
6. Python suggests clause changes by finding wording such as "substitute", "delete", "add the following" and "shall be read as".
7. A user confirms the suggested changes. Until then, drafts show a warning on those clauses.

## 5. Which clause applies

For a clause number within one agreement:

1. Start with the Part I clause.
2. Apply confirmed changes from Part II.
3. Apply confirmed corrigendum changes, oldest first.
4. Return the final text **and** the full history with page numbers.

If sources conflict and no confirmed change settles it, show both to the user. The contract's own priority order (Clause 5.2: Agreement, LOA, Tender, Part II, Part I, others) is shown as guidance. The software does not decide legal conflicts.

### Test case from the Sidhi-Singrauli contractor agreement, Volume I

| Clause | Expected result | PDF page |
|---|---|---|
| 14.1 | Part I text (p. 95) is not used alone; Corrigendum X applies: programme within 28 days of receiving the LOA | 671-672 |
| 60.1 | Part II replaces Part I | 172-173 |
| 60.2 | Part II replaces Part I: up to 75% recommended within 5 days, IPC within 21 days | 173 |

Reading is not accepted until these three come out right.

## 6. Drafting a letter

| Step | Done by | Result |
|---|---|---|
| 1. Understand the email | AI | Issues, clause numbers and search words, as fixed-format data |
| 2. Find clauses | Our software | Clauses in force, with history and pages |
| 3. Write the body | AI | Paragraphs, each listing the clause ids it uses |
| 4. Check | Our software | Quotes compared with stored text; unknown clauses flagged |
| 5. Complete | Our software | Address, references, dates, letter format; missing items as `[____]` |
| 6. Review | User | Edit, approve, download in Word |

Rules:
- The email is treated as information only. Instructions inside it are not followed.
- The AI receives only the clauses found in step 2, never the whole agreement.
- The AI does not calculate amounts.
- The system never sends a letter.
- The model name is a setting. Every call is recorded in `ai_usage`.

## 7. Main API

| Area | Requests |
|---|---|
| Login | `POST /login`, `POST /logout`, `GET /me` |
| Admin | `/admin/users`, `/admin/projects/:id/members`, `/admin/activity`, `/admin/ai-usage` |
| Projects | `GET/POST /projects`, `GET/PATCH /projects/:id` |
| Documents | `POST /projects/:id/documents`, `GET /projects/:id/documents/:docId/pages/:no` |
| Clauses | `GET /projects/:id/clauses?search=`, `PATCH /projects/:id/clause-changes/:changeId` |
| Letters | `POST /projects/:id/incoming`, `POST /projects/:id/letters`, `PATCH /projects/:id/letters/:letterId`, `GET /projects/:id/letters/:letterId/word` |
| Jobs | `GET /projects/:id/jobs/:jobId` |

## 8. Security and backup

- Passwords stored as Argon2 hashes; login kept in a secure, HTTP-only cookie.
- API key and database password only in a server settings file, never in Git.
- PostgreSQL and the worker are not reachable from the internet.
- Daily backup of the database and files, with a copy kept off the VPS.

## 9. Build order

1. Database tables and permission check
2. Login, users, projects
3. Large file upload and job queue
4. Page reading and OCR
5. Clauses and changes, proven with the section 5 test case
6. Drafting and quote check
7. Word output, register, launch
