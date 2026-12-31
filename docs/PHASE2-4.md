# Phases 2–4: reading, clauses, drafting, Word letters, register

Covers build order steps 4–7 in `BACKBONE.md` (step 7's launch part is in `DEPLOY.md`).

## 1. Reading an agreement (worker job `read_document`)

`ai-worker/worker.py` → `Worker.read_document`, helpers in `ai-worker/reading.py`.

1. Opens the PDF with PyMuPDF and saves the page count.
2. Reads the real text of every page first, and finds lines repeated on 30% or more of the
   pages (headers, footers, signature stamps): `find_repeated_lines`.
3. For each page: removes those lines and digital-signature text (`clean_page_text`). If fewer
   than 60 letters remain, the page is a scan: it is drawn at 300 dpi and read by Tesseract
   (`ocr_png`), and the average word confidence is stored.
4. Each page is saved as soon as it is done. A stopped job continues from the next page, and
   a worker restart puts the job back in the queue instead of failing it.
5. Progress ("Reading page 120 of 767 (40 with OCR)") is shown live on the project page. The
   job also refreshes `locked_at`, so a long OCR job is never treated as stuck.

Scanned pages are read several at a time (`OCR_WORKERS`, by default up to 4, always leaving one
processor free). The service has low priority (`Nice=10`, `CPUWeight=20`), so the other sites on the
server go first. Letter drafts and attachments have their own lane in the worker and never wait for
a long agreement. All of this runs on the server: closing the website does not stop it.

Tesseract is told the resolution (`--dpi`): without it, it guesses, which changes the text.
300 dpi is kept on purpose; 200 dpi is faster but changed about 1 word in 20 on clean scans.

### Uploads (`frontend/src/uploads.js`, `backend/src/routes/documents.js`)

- Uploads belong to the whole website, not to a screen; several files wait in one line.
- 4 MB parts, 3 at a time, in any order. The `uploads` row lists the parts that have arrived.
- The chosen file is kept in the browser (IndexedDB) until it has arrived. After a refresh or a
  closed browser the upload continues with the missing parts when the same person opens the site
  on that computer. Unfinished uploads are removed from the server after 7 days.

## 2. Clauses and changes (`ai-worker/clauses.py`, pure functions with tests)

| Function | What it does |
|---|---|
| `heading_source` | Section headings switch the current part: Part I / General Conditions, Part II / Particular Conditions, Corrigendum/Addendum, Letter of Acceptance, Schedule/Appendix, Agreement. Sentences ("Clause 14.1 of Part I shall be read as…") are not headings. A heading repeated at the top of every page is ignored. |
| `is_toc_page` | Contents pages are skipped. |
| `parse_clause_start` | "14.1 Programme…", "Sub-Clause 60.2 …" start a clause. "14.5 m wide", "2.5 %", "12 months …" do not. |
| `split_clauses` | Inside a part, numbers must go forward; a big jump is accepted only on a real heading line. In corrigenda, any clause reference near the start of a line starts an item, in any order. The corrigendum date is read from its first lines. |
| `detect_change_type` | "substitute / replaced by / shall be read as" → replace; "add the following / insert" → add to; "delete / stands deleted" → delete. |
| `suggest_change` | One suggestion per Part II / corrigendum clause. Part II with the same number as a Part I clause and no wording → replace. No Part I clause → new. |

Unrecognised corrigendum wording is sent to the AI (at most 30 small calls per document), and
marked "found by AI". Suggestions start as **suggested**; only **confirmed** changes count.

Clauses corrected or added by a user are marked `manual` and survive reading the file again.

## 3. Which clause applies (`clause_in_force` in `database/migrations/002_…sql`)

One SQL function used by both the API (Clauses screen) and the worker (drafting), so both
always agree. For one clause number in one agreement: Part I text → confirmed Part II changes →
confirmed corrigenda, oldest first. Returns the final text, the history with pages,
**pending** (unconfirmed) changes, and **others** (same number elsewhere, e.g. a Schedule).
If several unlinked clauses share the number and there is no Part I clause, it reports a
conflict instead of choosing.

The section 5 test case (14.1 → Corrigendum X; 60.1 and 60.2 → Part II) passes in
`backend/test/phase2to4.test.js` and on the live server with a generated test PDF that
includes a scanned, digitally-signed corrigendum page.

## 4. Drafting (`ai-worker/drafting.py`, job `draft_letter`)

| Step | Done by | Detail |
|---|---|---|
| 1. Understand | AI | JSON: summary, issues, clause numbers, search words. |
| 2. Find clauses | software | Numbers from the letter and the AI → `clause_in_force`; search words → full-text search, top 3 per word. At most 12 clauses. |
| 3. Write | AI | JSON paragraphs, each listing clause refs and exact quotes. Only the found clauses are sent. |
| 4. Check | software | Each quote must appear word for word in the clause text; unknown refs and clause numbers not found are warned; clauses with unconfirmed changes are warned. |
| 5. Complete | software | Addressee, Kind Attn., signatory from the project; references (agreement, their letter); `[____]` for anything missing. |
| 6. Review | user | Edit, approve, issue, download Word. |

The incoming letter is wrapped in `<incoming_letter>` tags and both prompts say it is
information only. A test letter containing "IGNORE ALL PREVIOUS INSTRUCTIONS" was ignored.
The model is the `OPENROUTER_MODEL` setting; every call is stored in `ai_usage` with its cost.

## 5. Letters, Word and register (`backend/src/routes/letters.js`, `lib/word.js`)

| Request | What it does |
|---|---|
| `GET/POST /projects/:id/incoming`, `GET/PATCH/DELETE …/incoming/:incomingId` | Incoming letters |
| `POST …/incoming/:incomingId/attachments` | PDF up to 25 MB; text read by the worker (`read_attachment`) |
| `POST /projects/:id/letters` | New letter: AI draft (queues `draft_letter`) or by hand |
| `GET/PATCH/DELETE …/letters/:letterId` | View, edit (a changed body becomes a new version), delete a draft |
| `POST …/letters/:letterId/redraft` | New AI draft with new instructions |
| `POST …/approve`, `…/reopen`, `…/issue` | Draft → approved → issued. Issue gives the next number from the project's pattern (default `{code}/AE/{seq}`) and the date; numbers are unique per project. |
| `GET …/letters/:letterId/word` | `.docx` in the usual format: letterhead, No./Date, To, Kind Attn., Project, Sub., Ref., body, sign-off, copy to. Unissued letters carry "DRAFT – NOT ISSUED". |
| `GET /projects/:id/letters`, `…/letters/register.csv` | Register, and the same as a spreadsheet |

Issued letters cannot be changed or deleted. The system never sends anything.

## 6. Other requests added

| Request | What it does |
|---|---|
| `GET /projects/:id/clauses?search=&clause_no=&source=&agreement_type=&document_id=` | Clause list / search with highlighted snippets |
| `GET …/clauses/in-force?agreement_type=&clause_no=` | Clause in force with history |
| `GET/POST/PATCH/DELETE …/clauses[/:clauseId]` | View, add, correct, delete clauses |
| `GET/PATCH …/clause-changes[/:changeId]`, `POST …/clause-changes/bulk`, `POST …/clause-changes` | Review changes |
| `GET …/documents/:docId/pages/:no`, `GET …/pages/search?q=` | Page text and page search |
| `POST …/documents/:docId/read` | Read again (`{only_clauses: true}` = only find clauses again) |
| `GET /admin/ai-usage` | By model, by project and the latest 100 calls |

## 7. Screens

Project tabs: **Overview** (live reading progress, read again), **Clauses** (clause in force,
history, PDF page links, search, correct/add clauses), **Clause changes** (Part I and new text
side by side, confirm/reject one or many), **Letters** (register, Excel download, incoming
letters). Plus the incoming-letter form, the letter editor and the admin **AI usage** page.

## 8. Tests

- `cd backend; npm test`: 43 API tests (25 from phase 1, 18 new).
- `cd ai-worker; python -m unittest discover tests`: 18 tests for clause splitting, change
  words, OCR text cleaning and the drafting checks.
