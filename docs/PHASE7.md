# Phase 7: letters from Gmail, sending by email

## Using it

1. **Connect** in the project form (Gmail section, when creating or editing a project) or under Letters →
   Choose from Gmail. Choose an account that is already connected, or enter a Gmail address and its
   **app password** (the page shows how to get one). A project can have several accounts, and one account
   can serve many projects.
2. **Find the email.** The list shows the sender's email, the mailbox it came into and the date. With several
   accounts, "All mailboxes" shows them together. Filters: sender, Authority or Contractor (by the emails entered
   in the project), dates, with files, unread, and brought in or not. They search the whole mailbox in Gmail.
3. **Bring in a letter.** Open an email, tick the attachments, say who it is from, then
   "Bring in and draft reply". "Enter received letter" (by hand) works as before.
4. **Check.** Sender, letter number and dates are filled in where the email states them.
5. **Send.** After the letter is approved and issued: add the signed PDF, press "Send by email", check, send.

Everyone who can open a project, and the admin, can read the mailbox connected to it and send from it.
Use a project mailbox, not a private one.

## How it works

| Part | Choice | Why |
|---|---|---|
| Reading | IMAP (`imapflow`), mailbox opened read-only | Emails are never marked read, moved or deleted |
| Sending | SMTP (`nodemailer`), port 465 | The letter also appears in Gmail's Sent folder |
| App password | AES-256-GCM with `MAIL_KEY`, tied to its address | A copy of the database alone does not reveal it |
| Import | Email's Message-ID is unique per project | Pressing twice brings the letter in once |
| Sending twice | Each window has its own request id, saved before sending | A repeated request does not send a second email |
| Several accounts | `project_mail_accounts`; the letter remembers its mailbox | The reply goes out from the address the letter came to; the sender can choose another |
| New project | Account is checked at once, stored only when the project is created | No passwords left behind by forms nobody finished |
| Lost connection while sending | Shown as "Check Gmail" | The software does not guess that it was or was not sent |

- Attachments read: PDF (scans by OCR), JPG, PNG, DOCX, XLSX, up to 25 MB each. The content decides the type,
  not the name. Other types (ZIP, DOC, XLS, DWG) stay in Gmail.
- The draft uses up to 40,000 characters of attachments, shared between them. When something was cut or could
  not be read, the draft says so.
- Only issued letters can be sent, and only when a person presses "Send letter".
- Email text is data for the AI, never an instruction; the letter is still checked and approved by a person.

Code: `backend/src/lib/mail.js`, `mailtext.js`, `secrets.js`, `files.js`, `routes/mail.js`; `ai-worker/office.py`;
`frontend/src/pages/InboxPage.jsx`, `components/ConnectMail.jsx`, `components/SendLetter.jsx`.
Tests use a stand-in Gmail (`backend/test/fake-gmail.js`); no test contacts Google.
