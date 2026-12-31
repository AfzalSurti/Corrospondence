-- Gmail: one mailbox per project (several projects may use the same one), received emails
-- brought in as incoming letters, and issued letters sent from the software.

-- The app password is stored encrypted (AES-256-GCM). The key is MAIL_KEY in backend/.env,
-- so a copy of the database alone does not open anybody's mailbox.
CREATE TABLE mail_accounts (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         text        NOT NULL,
  password_enc  text        NOT NULL,
  created_by    bigint      REFERENCES users (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX mail_accounts_email ON mail_accounts (lower(email));

ALTER TABLE projects ADD COLUMN mail_account_id bigint REFERENCES mail_accounts (id) ON DELETE SET NULL;
CREATE INDEX projects_mail_account ON projects (mail_account_id) WHERE mail_account_id IS NOT NULL;

-- Where an incoming letter came from: needed to reply in the same conversation,
-- and to never bring the same email in twice.
ALTER TABLE incoming ADD COLUMN mail_message_id text;
ALTER TABLE incoming ADD COLUMN mail_from text;
ALTER TABLE incoming ADD COLUMN mail_cc text[] NOT NULL DEFAULT '{}';
CREATE UNIQUE INDEX incoming_mail_message ON incoming (project_id, mail_message_id) WHERE mail_message_id IS NOT NULL;

-- Attachments may now also be pictures, Word and Excel files.
ALTER TABLE attachments ADD COLUMN content_type text NOT NULL DEFAULT 'application/pdf';

-- Signed copies (PDF) kept with an issued letter.
CREATE TABLE letter_files (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  letter_id     bigint      NOT NULL REFERENCES letters (id) ON DELETE CASCADE,
  file_name     text        NOT NULL,
  storage_path  text        NOT NULL,
  size_bytes    bigint      NOT NULL,
  created_by    bigint      REFERENCES users (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX letter_files_letter ON letter_files (letter_id);

-- Every email sent with a letter. 'unknown' = the connection broke at the last moment, so
-- Gmail may or may not have sent it; a person checks the Sent folder.
CREATE TABLE letter_emails (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  letter_id    bigint      NOT NULL REFERENCES letters (id) ON DELETE CASCADE,
  request_id   uuid        NOT NULL UNIQUE, -- the same press of "Send" can never send twice
  from_email   text        NOT NULL,
  to_emails    text[]      NOT NULL,
  cc_emails    text[]      NOT NULL DEFAULT '{}',
  subject      text        NOT NULL,
  body         text        NOT NULL,
  file_names   text[]      NOT NULL DEFAULT '{}',
  message_id   text        NOT NULL,
  status       text        NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed', 'unknown')),
  error        text,
  sent_by      bigint      REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX letter_emails_letter ON letter_emails (letter_id, id DESC);
