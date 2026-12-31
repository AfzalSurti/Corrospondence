-- Speed: indexes for lookups that had to read whole tables, and a signal that wakes the
-- worker at once. New: deadlines, questions to the agreements, memory of earlier letters.

-- ---------- Speed ----------

-- The newest draft job of a letter (letter list, letter screen).
CREATE INDEX jobs_letter ON jobs (((payload->>'letter_id')::bigint), id DESC) WHERE type = 'draft_letter';
CREATE INDEX jobs_running ON jobs (locked_at) WHERE status = 'running';
CREATE INDEX incoming_project ON incoming (project_id);
CREATE INDEX letters_incoming ON letters (incoming_id);
CREATE INDEX letter_clauses_version ON letter_clauses (letter_version_id);
-- Reading a file again deletes its clauses; without these, each deleted clause read whole tables.
CREATE INDEX letter_clauses_clause ON letter_clauses (clause_id);
CREATE INDEX clause_changes_old ON clause_changes (old_clause_id);
CREATE INDEX clause_changes_waiting ON clause_changes (agreement_id) WHERE status = 'suggested';
-- The same PDF in another project: its pages are copied instead of read by OCR again.
CREATE INDEX documents_sha256 ON documents (sha256);

-- A new job wakes the worker when it is committed (the worker listens on channel "jobs").
CREATE FUNCTION notify_new_job() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('jobs', '');
  RETURN NULL;
END;
$$;
CREATE TRIGGER jobs_notify AFTER INSERT ON jobs FOR EACH STATEMENT EXECUTE FUNCTION notify_new_job();

-- ---------- Deadlines ----------

CREATE TABLE deadlines (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id      bigint NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  incoming_id     bigint REFERENCES incoming (id) ON DELETE CASCADE,
  -- reply: done by itself when a reply is issued. action: somebody must mark it done.
  kind            text   NOT NULL DEFAULT 'action' CHECK (kind IN ('reply', 'action')),
  title           text   NOT NULL,
  due_date        date   NOT NULL,
  agreement_type  text   CHECK (agreement_type IN ('client_ae', 'client_contractor')),
  clause_no       text,
  evidence        text,  -- the words of the clause that give the time limit
  -- suggested: found by the software, counts only after a person confirms it.
  status          text   NOT NULL DEFAULT 'open' CHECK (status IN ('suggested', 'open', 'done', 'dismissed')),
  created_by      bigint REFERENCES users (id) ON DELETE SET NULL,
  closed_by       bigint REFERENCES users (id) ON DELETE SET NULL,
  closed_at       timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deadlines_project ON deadlines (project_id, status, due_date);
CREATE INDEX deadlines_incoming ON deadlines (incoming_id);

-- ---------- Questions to the agreements ----------

CREATE TABLE questions (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id      bigint NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  agreement_type  text   CHECK (agreement_type IN ('client_ae', 'client_contractor')), -- empty = both
  question        text   NOT NULL,
  status          text   NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'done', 'failed')),
  found           boolean,
  answer          text,
  sources         jsonb  NOT NULL DEFAULT '[]',
  warnings        jsonb  NOT NULL DEFAULT '[]',
  error           text,
  created_by      bigint REFERENCES users (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX questions_project ON questions (project_id, id DESC);

-- ---------- Memory of earlier letters ----------

ALTER TABLE incoming ADD COLUMN search_index tsvector GENERATED ALWAYS AS
  (to_tsvector('english', coalesce(subject, '') || ' ' || left(coalesce(body, ''), 100000))) STORED;
CREATE INDEX incoming_search ON incoming USING gin (search_index);
ALTER TABLE letter_versions ADD COLUMN search_index tsvector GENERATED ALWAYS AS
  (to_tsvector('english', left(body, 100000))) STORED;
CREATE INDEX letter_versions_search ON letter_versions USING gin (search_index);
-- Earlier letters the AI was shown for this draft: [{kind, id, label}]
ALTER TABLE letters ADD COLUMN related jsonb NOT NULL DEFAULT '[]';
