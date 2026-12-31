# Phase 6: speed, deadlines, questions, memory of earlier letters

## Speed (measured on a test project with 10,500 pages, 9,000 clauses, 5,000 letters)

| What | Before | After | How |
|---|---|---|---|
| Letter register | 583 ms | 14–20 ms | index on the draft job of a letter |
| Received letters | 361 ms | 16–25 ms | indexes on project and on replies |
| Clause changes | 132 ms, 2.8 MB | 18 ms, 140 KB | 50 at a time; long texts only for those 50 |
| Start of a job | up to 3 s | about 0.03 s | PostgreSQL `NOTIFY` wakes the worker |
| Same PDF in a second project | full OCR again | under 1 s | pages are copied (same SHA-256) |
| Website files | 389 KB | about 124 KB | gzip in nginx (`deploy/nginx-speed.conf`) |

- **Lanes:** one lane reads agreements; `QUICK_LANES` (3) lanes do drafts, questions and attachments, so
  several people are served at once. A draft waits until its letter's attachments have been read.
- **PDF library:** MuPDF may only be used by one thread. `reading.PDF_LOCK` now guards every use; before,
  an attachment and an agreement could be opened at the same moment.
- **AI and transactions:** unclear clause changes are checked 5 at a time, before the transaction starts.
- **Screens** seen before show their last data at once and then refresh (`useApi`). The memory is emptied by
  every change and at log-out.
- **"Read again"** always really reads the file; it never copies pages.

## Deadlines

- Typed by a user, chosen on a received letter ("Reply within 7 / 14 / 28 days"), or suggested during drafting.
- For a suggestion the AI only points at words in a clause. The software checks that the clause contains
  those words and that number of days, and adds the days to the date received. Working days are not
  suggested (they need a holiday calendar). A suggestion counts only after a person confirms it.
- Issuing a reply closes its "reply by" date. Other deadlines are closed by a person.
- The first page shows open deadlines that are late or due within 14 days. No emails are sent yet.

## Ask the agreement

`questions` row + `answer_question` job -> `ai-worker/questions.py`. The software finds clauses in force and
pages; the AI answers only from them; every quote is compared with the stored text and marked. At most
5 questions of a project wait at the same time.

## Memory of earlier letters

A draft is shown up to 5 earlier letters of the same project: issued letters of ours and received ones, found
by subject; a letter whose number is mentioned comes first. If the draft differs from what we wrote before,
a warning is added. They are listed on the letter under "Earlier letters considered".
