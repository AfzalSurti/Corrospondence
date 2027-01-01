# Phase 8: instructions first, then ask or change with AI

## Using it

1. **Before drafting.** Opening an email shows its text, files and details: who it is from, their letter number,
   their date, the day it came. Correct them, write your instructions for the reply, then "Bring in and draft reply".
   A letter number or date that stands only in the attached file is filled in while drafting, with a note to check it.
2. **Ask.** On the letter, "Ask or change with AI": type a question and press "Ask". It never changes the letter.
   It also works on approved and issued letters.
3. **Change.** Say what should be different and press "Change the letter" (drafts only). "See what changed" shows
   before and after; "Undo this change" brings the old text back. Every version can be used again under "Versions".

## Safeguards

- The AI returns edits of single paragraphs. The software applies them, so other paragraphs cannot change.
- Quotes are compared with the clause text; clauses that were not found are pointed out; a figure that stands in none
  of the texts is pointed out.
- If somebody edits the letter while the AI works, the AI's change is refused, not merged.
- One message at a time for each letter. Everybody in the project sees the messages.
- Date, addressee, references and signatory are fields on the form; the AI does not change them.

Code: `ai-worker/letter_chat.py`, `backend/src/routes/letters.js` (messages, restore),
`frontend/src/components/LetterChat.jsx`; table `letter_messages` (migration 007).
