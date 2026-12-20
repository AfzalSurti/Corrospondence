-- Phases 2-4: page reading, clauses and changes, drafting, Word letters, register.
-- Only additions; nothing from 001 is removed.

-- ---------- Reading ----------

-- Why reading failed, shown on the project page.
ALTER TABLE documents ADD COLUMN error text;

-- Page text search (find where a phrase appears in the PDF).
ALTER TABLE pages ADD COLUMN search_index tsvector
  GENERATED ALWAYS AS (to_tsvector('english', coalesce(text, ''))) STORED;
CREATE INDEX pages_search ON pages USING gin (search_index);

-- ---------- Clauses ----------

-- Where in the document a clause came from, so a re-read replaces only its own clauses.
-- 'rules' = found by numbering rules, 'ai' = by the AI fallback, 'manual' = typed by a user.
ALTER TABLE clauses ADD COLUMN found_by text NOT NULL DEFAULT 'rules'
  CHECK (found_by IN ('rules', 'ai', 'manual'));
-- Order inside the document, used for "oldest first" when dates are missing.
ALTER TABLE clauses ADD COLUMN seq integer;
ALTER TABLE clauses ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX clauses_document ON clauses (document_id);

-- Which clause number a change applies to (kept even when the Part I clause is missing),
-- the words that made the software suggest it, and who decided and when.
ALTER TABLE clause_changes ADD COLUMN agreement_id bigint REFERENCES agreements (id) ON DELETE CASCADE;
ALTER TABLE clause_changes ADD COLUMN target_clause_no text;
ALTER TABLE clause_changes ADD COLUMN evidence text;
ALTER TABLE clause_changes ADD COLUMN confirmed_at timestamptz;
ALTER TABLE clause_changes ADD COLUMN found_by text NOT NULL DEFAULT 'rules'
  CHECK (found_by IN ('rules', 'ai', 'manual'));
CREATE INDEX clause_changes_target ON clause_changes (agreement_id, target_clause_no);
CREATE INDEX clause_changes_new ON clause_changes (new_clause_id);

-- ---------- Letters ----------

ALTER TABLE incoming ADD COLUMN agreement_type text
  CHECK (agreement_type IN ('client_ae', 'client_contractor'));
ALTER TABLE incoming ADD COLUMN sender_name text;

ALTER TABLE attachments ADD COLUMN size_bytes bigint;
ALTER TABLE attachments ADD COLUMN status text NOT NULL DEFAULT 'uploaded'
  CHECK (status IN ('uploaded', 'ready', 'failed'));
CREATE INDEX attachments_incoming ON attachments (incoming_id);

ALTER TABLE letters ADD COLUMN agreement_type text
  CHECK (agreement_type IN ('client_ae', 'client_contractor'));
-- Extra instructions from the user for the AI ("ask for a revised programme").
ALTER TABLE letters ADD COLUMN instructions text;
ALTER TABLE letters ADD COLUMN to_name text;
ALTER TABLE letters ADD COLUMN to_address text;
ALTER TABLE letters ADD COLUMN kind_attention text;
ALTER TABLE letters ADD COLUMN signatory_name text;
ALTER TABLE letters ADD COLUMN signatory_designation text;
ALTER TABLE letters ADD COLUMN copy_to text;
-- Things the check step found (unknown clauses, quotes that don't match, missing items).
ALTER TABLE letters ADD COLUMN warnings jsonb NOT NULL DEFAULT '[]';
ALTER TABLE letters ADD COLUMN approved_by bigint REFERENCES users (id);
ALTER TABLE letters ADD COLUMN approved_at timestamptz;
ALTER TABLE letters ADD COLUMN issued_by bigint REFERENCES users (id);
ALTER TABLE letters ADD COLUMN issued_at timestamptz;
ALTER TABLE letters ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX letters_project ON letters (project_id, created_at DESC);
-- A letter number, once given, is unique inside the project (already a UNIQUE rule);
-- an issued letter must have one.
ALTER TABLE letters ADD CONSTRAINT letters_issued_has_number
  CHECK (status <> 'issued' OR letter_no IS NOT NULL);

-- Letter-number pattern per project, e.g. "{code}/AE/{seq}". {seq} becomes 001, 002, ...
ALTER TABLE projects ADD COLUMN letter_no_format text;

ALTER TABLE letter_clauses ADD COLUMN clause_no text;
ALTER TABLE letter_clauses ADD COLUMN problem text;

CREATE INDEX jobs_project ON jobs (project_id, id DESC);

-- Re-reading one document must not wipe changes that other documents made to its
-- clauses: the change keeps its clause number and only loses the link.
ALTER TABLE clause_changes DROP CONSTRAINT clause_changes_old_clause_id_fkey;
ALTER TABLE clause_changes ADD CONSTRAINT clause_changes_old_clause_id_fkey
  FOREIGN KEY (old_clause_id) REFERENCES clauses (id) ON DELETE SET NULL;

-- ---------- Which clause applies (docs/BACKBONE.md section 5) ----------
--
-- For one clause number inside one agreement:
--   1. start with the Part I clause;
--   2. apply confirmed changes from Part II;
--   3. apply confirmed corrigendum changes, oldest first;
--   4. return the final text and the full history with pages.
-- Suggested (unconfirmed) changes are returned separately as "pending", so screens and
-- drafts can warn about them. Clauses with the same number that no change links
-- (e.g. "1.1" in the Agreement and in a Schedule) are returned as "others".
-- Used by the API (clause screen) and by the worker (drafting), so both agree.
CREATE FUNCTION clause_in_force(p_agreement_id bigint, p_clause_no text) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  base       clauses%ROWTYPE;
  ch         record;
  entry      jsonb;
  final_text text;
  final_title text;
  final_clause_id bigint;
  is_deleted boolean := false;
  has_text   boolean := false;
  conflict   boolean := false;
  history    jsonb := '[]'::jsonb;
  pending    jsonb := '[]'::jsonb;
  others     jsonb;
BEGIN
  SELECT * INTO base FROM clauses
   WHERE agreement_id = p_agreement_id AND clause_no = p_clause_no AND source = 'part_1'
   ORDER BY document_id, seq NULLS LAST, id
   LIMIT 1;
  IF FOUND THEN
    final_text := base.text;
    final_title := base.title;
    final_clause_id := base.id;
    has_text := true;
    history := history || jsonb_build_array(jsonb_build_object(
      'step', 'base', 'clause_id', base.id, 'source', base.source, 'source_date', base.source_date,
      'document_id', base.document_id, 'page_from', base.page_from, 'page_to', base.page_to,
      'title', base.title, 'text', base.text));
  END IF;

  FOR ch IN
    SELECT cc.id AS change_id, cc.change_type, cc.status, cc.evidence, cc.found_by,
           c.id AS clause_id, c.source, c.source_date, c.document_id, c.page_from, c.page_to,
           c.title, c.text
      FROM clause_changes cc JOIN clauses c ON c.id = cc.new_clause_id
     WHERE cc.agreement_id = p_agreement_id AND cc.target_clause_no = p_clause_no
       AND cc.status <> 'rejected'
     ORDER BY CASE c.source WHEN 'part_2' THEN 1 WHEN 'corrigendum' THEN 2 ELSE 3 END,
              c.source_date NULLS LAST, c.document_id, c.seq NULLS LAST, c.id
  LOOP
    entry := jsonb_build_object(
      'step', ch.change_type, 'change_id', ch.change_id, 'status', ch.status, 'evidence', ch.evidence,
      'found_by', ch.found_by, 'clause_id', ch.clause_id, 'source', ch.source,
      'source_date', ch.source_date, 'document_id', ch.document_id, 'page_from', ch.page_from,
      'page_to', ch.page_to, 'title', ch.title, 'text', ch.text);
    IF ch.status = 'suggested' THEN
      pending := pending || jsonb_build_array(entry);
      CONTINUE;
    END IF;
    IF ch.change_type = 'delete' THEN
      final_text := NULL;
      is_deleted := true;
    ELSIF ch.change_type = 'add_to' THEN
      final_text := CASE WHEN final_text IS NULL THEN ch.text ELSE final_text || E'\n\n' || ch.text END;
      is_deleted := false;
    ELSE -- replace, new
      final_text := ch.text;
      final_title := coalesce(ch.title, final_title);
      is_deleted := false;
    END IF;
    final_clause_id := ch.clause_id;
    has_text := true;
    history := history || jsonb_build_array(entry);
  END LOOP;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'clause_id', c.id, 'source', c.source, 'source_date', c.source_date,
           'document_id', c.document_id, 'page_from', c.page_from, 'page_to', c.page_to,
           'title', c.title, 'text', c.text) ORDER BY c.document_id, c.seq NULLS LAST, c.id), '[]'::jsonb)
    INTO others
    FROM clauses c
   WHERE c.agreement_id = p_agreement_id AND c.clause_no = p_clause_no
     AND c.id <> coalesce(base.id, 0)
     AND NOT EXISTS (SELECT 1 FROM clause_changes cc
                      WHERE cc.new_clause_id = c.id AND cc.status <> 'rejected');

  -- No Part I clause and no change: use the only clause with this number, if there is
  -- just one. If there are several, the user must choose (shown as a conflict).
  IF NOT has_text AND NOT is_deleted THEN
    IF jsonb_array_length(others) = 1 THEN
      final_text := others->0->>'text';
      final_title := others->0->>'title';
      final_clause_id := (others->0->>'clause_id')::bigint;
      has_text := true;
      history := history || jsonb_build_array((others->0) || jsonb_build_object('step', 'only_source'));
      others := '[]'::jsonb;
    ELSIF jsonb_array_length(others) > 1 THEN
      conflict := true;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'agreement_id', p_agreement_id,
    'clause_no', p_clause_no,
    'found', has_text OR is_deleted OR jsonb_array_length(others) > 0 OR jsonb_array_length(pending) > 0,
    'title', final_title,
    'text', final_text,
    'clause_id', final_clause_id,
    'deleted', is_deleted,
    'conflict', conflict,
    'history', history,
    'pending', pending,
    'others', others);
END;
$$;
