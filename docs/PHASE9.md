# Phase 9: other documents of a project

## Using it

1. On the project page, under the two agreements: "Other documents", "Add a document". Choose the file (PDF, Word,
   Excel, JPG or PNG) and enter its name and a description. Both are required: the AI decides by them when it needs
   the document, so write what is in it and when to use it.
2. It is read on the server like an agreement, with OCR for scans. The website can be closed.
3. From then on it is used in new drafts, in "Ask or change with AI" and on the Ask page. Naming a document in the
   instructions or the question makes sure it is used.
4. The letter page lists the documents that were considered, and each quote taken from them with its page.

## How it is used

- The AI sees the list of names and descriptions and names those it needs. A short document is then given whole, of a
  long one the pages that match; matching pages of the remaining documents are added (`ai-worker/other_documents.py`).
- Quotes are compared with the text of the page, as for clauses. A quote that is not there gives a warning.
- These documents are never split into clauses, never change the agreement and never set a deadline. Where one differs
  from the agreement, the AI is told to follow the agreement and point out the difference.
- A document still being read, or that could not be read, gives a warning in the draft.
- Every line is kept, also rows that differ only in their numbers (rate lists). For agreements repeated headers are removed.
- Word and Excel files have no page numbers, so only their name is given.

Code: `ai-worker/other_documents.py`, `backend/src/routes/documents.js`, `frontend/src/components/OtherDocuments.jsx`;
migration 008 (agreement type `other`, title and description of documents, document quotes in `letter_clauses`).
