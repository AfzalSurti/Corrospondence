-- A project can have several Gmail accounts (and an account can serve several projects).
CREATE TABLE project_mail_accounts (
  project_id       bigint      NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  mail_account_id  bigint      NOT NULL REFERENCES mail_accounts (id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, mail_account_id)
);
CREATE INDEX project_mail_accounts_account ON project_mail_accounts (mail_account_id);

-- Accounts that are already connected stay connected.
INSERT INTO project_mail_accounts (project_id, mail_account_id)
SELECT id, mail_account_id FROM projects WHERE mail_account_id IS NOT NULL;
ALTER TABLE projects DROP COLUMN mail_account_id;

-- The mailbox a letter was brought in from: the reply goes out from the same address.
ALTER TABLE incoming ADD COLUMN mail_account_id bigint REFERENCES mail_accounts (id) ON DELETE SET NULL;
CREATE INDEX incoming_mail_account ON incoming (mail_account_id) WHERE mail_account_id IS NOT NULL;
