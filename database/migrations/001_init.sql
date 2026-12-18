-- Phase 1 schema. Matches docs/BACKBONE.md section 2.
-- Every project detail is optional (no NOT NULL on project fields).

-- ---------- People and projects ----------

CREATE TABLE users (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name          text        NOT NULL,
  email         text        NOT NULL,
  password_hash text        NOT NULL,
  role          text        NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  is_active     boolean     NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);
-- Email is unique regardless of capital letters.
CREATE UNIQUE INDEX users_email_unique ON users (lower(email));

CREATE TABLE projects (
  id                       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code                     text,
  name                     text,
  name_of_work             text,
  nh_no                    text,
  chainage_from            text,
  chainage_to              text,
  length_km                numeric(10, 3),
  state                    text,
  contract_type            text,
  contract_price           numeric(16, 2),
  construction_months      integer,
  defect_liability_months  integer,
  retention_percent        numeric(5, 2),
  created_by               bigint REFERENCES users (id),
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE project_members (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  bigint NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  user_id     bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, user_id)
);
CREATE INDEX project_members_user ON project_members (user_id);

CREATE TABLE parties (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id      bigint NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  type            text   NOT NULL CHECK (type IN ('authority', 'contractor', 'ae_firm')),
  name            text,
  addresses       text,
  email           text,
  contact_person  text,
  designation     text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, type)
);

CREATE TABLE project_dates (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id      bigint NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  agreement_type  text   NOT NULL CHECK (agreement_type IN ('client_ae', 'client_contractor')),
  kind            text   NOT NULL CHECK (kind IN ('loa', 'agreement', 'commencement')),
  date            date,
  reference_no    text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, agreement_type, kind)
);

-- ---------- Agreements ----------

CREATE TABLE agreements (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  bigint NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  type        text   NOT NULL CHECK (type IN ('client_ae', 'client_contractor')),
  title       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, type)
);

CREATE TABLE documents (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  agreement_id  bigint  NOT NULL REFERENCES agreements (id) ON DELETE CASCADE,
  volume_no     integer,
  file_name     text    NOT NULL,
  storage_path  text    NOT NULL,
  size_bytes    bigint  NOT NULL,
  sha256        text    NOT NULL,
  page_count    integer,
  status        text    NOT NULL DEFAULT 'uploaded'
                CHECK (status IN ('uploaded', 'reading', 'ready', 'failed')),
  uploaded_by   bigint  REFERENCES users (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agreement_id, sha256)
);

-- Chunked uploads in progress. A row is deleted once the file becomes a document.
CREATE TABLE uploads (
  id              uuid PRIMARY KEY,
  project_id      bigint  NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  agreement_type  text    NOT NULL CHECK (agreement_type IN ('client_ae', 'client_contractor')),
  volume_no       integer,
  file_name       text    NOT NULL,
  size_bytes      bigint  NOT NULL,
  received_bytes  bigint  NOT NULL DEFAULT 0,
  created_by      bigint  NOT NULL REFERENCES users (id),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pages (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_id     bigint  NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  page_no         integer NOT NULL,
  text            text,
  method          text    CHECK (method IN ('pdf_text', 'ocr')),
  ocr_confidence  numeric(5, 2),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, page_no)
);

CREATE TABLE clauses (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  agreement_id  bigint NOT NULL REFERENCES agreements (id) ON DELETE CASCADE,
  document_id   bigint REFERENCES documents (id) ON DELETE CASCADE,
  source        text   NOT NULL CHECK (source IN
                ('agreement', 'loa', 'part_2', 'part_1', 'corrigendum', 'schedule', 'other')),
  source_date   date,
  clause_no     text,
  title         text,
  text          text   NOT NULL,
  page_from     integer,
  page_to       integer,
  search_index  tsvector GENERATED ALWAYS AS
                (to_tsvector('english', coalesce(clause_no, '') || ' ' || coalesce(title, '') || ' ' || text)) STORED,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX clauses_search ON clauses USING gin (search_index);
CREATE INDEX clauses_number ON clauses (agreement_id, clause_no);

CREATE TABLE clause_changes (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  old_clause_id  bigint REFERENCES clauses (id) ON DELETE CASCADE,
  new_clause_id  bigint NOT NULL REFERENCES clauses (id) ON DELETE CASCADE,
  change_type    text   NOT NULL CHECK (change_type IN ('replace', 'add_to', 'delete', 'new')),
  status         text   NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested', 'confirmed', 'rejected')),
  confirmed_by   bigint REFERENCES users (id),
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- ---------- Letters (tables ready now, screens come in later phases) ----------

CREATE TABLE incoming (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id     bigint NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  from_party     text   CHECK (from_party IN ('authority', 'contractor', 'other')),
  subject        text,
  body           text,
  reference_no   text,
  letter_date    date,
  received_date  date,
  created_by     bigint REFERENCES users (id),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE attachments (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  incoming_id   bigint NOT NULL REFERENCES incoming (id) ON DELETE CASCADE,
  file_name     text   NOT NULL,
  storage_path  text   NOT NULL,
  text          text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE letters (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id   bigint NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  incoming_id  bigint REFERENCES incoming (id) ON DELETE SET NULL,
  to_party     text   CHECK (to_party IN ('authority', 'contractor', 'other')),
  letter_no    text,
  letter_date  date,
  subject      text,
  status       text   NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'issued')),
  created_by   bigint REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, letter_no)
);

CREATE TABLE letter_versions (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  letter_id   bigint  NOT NULL REFERENCES letters (id) ON DELETE CASCADE,
  version_no  integer NOT NULL,
  body        text    NOT NULL,
  created_by  bigint  REFERENCES users (id),
  made_by_ai  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (letter_id, version_no)
);

CREATE TABLE letter_clauses (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  letter_version_id  bigint  NOT NULL REFERENCES letter_versions (id) ON DELETE CASCADE,
  clause_id          bigint  REFERENCES clauses (id) ON DELETE SET NULL,
  quoted_text        text,
  quote_matches      boolean,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE letter_references (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  letter_id       bigint  NOT NULL REFERENCES letters (id) ON DELETE CASCADE,
  order_no        integer NOT NULL,
  reference_text  text    NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- ---------- System ----------

CREATE TABLE jobs (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type        text    NOT NULL,
  project_id  bigint  REFERENCES projects (id) ON DELETE CASCADE,
  payload     jsonb   NOT NULL DEFAULT '{}',
  status      text    NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'running', 'done', 'failed')),
  progress    integer NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  message     text,
  attempts    integer NOT NULL DEFAULT 0,
  error       text,
  locked_at   timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_waiting ON jobs (created_at) WHERE status = 'waiting';

CREATE TABLE activity_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     bigint REFERENCES users (id) ON DELETE SET NULL,
  project_id  bigint REFERENCES projects (id) ON DELETE SET NULL,
  action      text   NOT NULL,
  details     jsonb  NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_log_time ON activity_log (created_at DESC);

CREATE TABLE ai_usage (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  bigint REFERENCES projects (id) ON DELETE SET NULL,
  user_id     bigint REFERENCES users (id) ON DELETE SET NULL,
  job_id      bigint REFERENCES jobs (id) ON DELETE SET NULL,
  model       text   NOT NULL,
  tokens_in   integer NOT NULL DEFAULT 0,
  tokens_out  integer NOT NULL DEFAULT 0,
  cost        numeric(12, 6),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Login sessions (used by connect-pg-simple in the Node API).
CREATE TABLE session (
  sid     varchar      NOT NULL PRIMARY KEY,
  sess    json         NOT NULL,
  expire  timestamp(6) NOT NULL
);
CREATE INDEX session_expire ON session (expire);
