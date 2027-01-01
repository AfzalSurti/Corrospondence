# Phase 10: reference files for a reply, and more accurate drafts

## Reference files

Before the AI drafts, add files it should know for this reply: earlier letters, approvals, site records. Several at
once; PDF, Word, Excel, JPG or PNG, up to 25 MB each. They can be added

- in the Gmail window, before "Bring in and draft reply",
- on the page of a received letter, under "Draft a reply",
- on the letter page, before "Write a new draft".

The draft waits until they are read. Short files are given to the AI whole; of long ones the beginning and the parts
that fit the letter (at most the first 100 pages of a PDF are read). The letter page lists them, quotes from them are
checked, and a file that could not be read gives a warning. For documents that matter to many letters, use "Other
documents" on the project page instead. A letter that replies to nothing has no reference files.

## How drafts became more accurate

- Every separate point of their letter gets a number, with the facts they state. The AI must answer each point.
- The user's instructions also steer the search for clauses. Clause numbers in them are always looked up.
- Every point gets its share of the clauses, and clauses that the main ones refer to are added.
- The software checks the draft: quotes, clause numbers, figures that stand in none of the texts, unanswered points.
  If it finds something, the AI corrects the draft once. The better draft is kept; what is left is shown as a warning.
- An AI answer that was cut off is asked for again with more room.

`OPENROUTER_DRAFT_MODEL` in `ai-worker/.env` can name a stronger model used only for writing and changing letters.
Empty = the same model as everywhere else.

Code: `ai-worker/references.py`, `write_checked` in `ai-worker/drafting.py`, `frontend/src/components/ReferenceFiles.jsx`;
migration 009 (`attachments.is_reference`).
