-- Talking with the AI about one letter: questions, and changes it makes to a draft.
CREATE TABLE letter_messages (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  letter_id        bigint      NOT NULL REFERENCES letters (id) ON DELETE CASCADE,
  kind             text        NOT NULL CHECK (kind IN ('question', 'change')), -- a question never changes the letter
  message          text        NOT NULL,
  status           text        NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'done', 'failed')),
  answer           text,
  sources          jsonb       NOT NULL DEFAULT '[]', -- quotes in an answer, compared with the clause text
  changes          jsonb       NOT NULL DEFAULT '[]', -- [{part, before, after}] of each changed paragraph
  warnings         jsonb       NOT NULL DEFAULT '[]',
  base_version_no  integer,    -- the version before a change (for "Undo")
  version_no       integer,    -- the version the change made; empty = nothing was changed
  error            text,
  created_by       bigint      REFERENCES users (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX letter_messages_letter ON letter_messages (letter_id, id);
-- One message at a time for each letter.
CREATE UNIQUE INDEX letter_messages_waiting ON letter_messages (letter_id) WHERE status = 'waiting';
