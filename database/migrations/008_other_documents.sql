-- Other documents of a project (guidelines, minutes, rate lists ...), each with a name and a description.
-- They are stored and read like agreement files, under a third kind "other", but never split into clauses.

ALTER TABLE agreements DROP CONSTRAINT agreements_type_check;
ALTER TABLE agreements ADD CONSTRAINT agreements_type_check CHECK (type IN ('client_ae', 'client_contractor', 'other'));
ALTER TABLE uploads DROP CONSTRAINT uploads_agreement_type_check;
ALTER TABLE uploads ADD CONSTRAINT uploads_agreement_type_check CHECK (agreement_type IN ('client_ae', 'client_contractor', 'other'));
ALTER TABLE questions DROP CONSTRAINT questions_agreement_type_check;
ALTER TABLE questions ADD CONSTRAINT questions_agreement_type_check CHECK (agreement_type IN ('client_ae', 'client_contractor', 'other'));

ALTER TABLE documents ADD COLUMN title text;
ALTER TABLE documents ADD COLUMN description text;
ALTER TABLE uploads ADD COLUMN title text;
ALTER TABLE uploads ADD COLUMN description text;

-- Word and Excel files have no pages; their text is stored in parts.
ALTER TABLE pages DROP CONSTRAINT pages_method_check;
ALTER TABLE pages ADD CONSTRAINT pages_method_check CHECK (method IN ('pdf_text', 'ocr', 'office'));

-- A letter can also quote such a document. The title stays when the document is deleted.
ALTER TABLE letter_clauses ADD COLUMN document_id bigint REFERENCES documents (id) ON DELETE SET NULL;
ALTER TABLE letter_clauses ADD COLUMN document_title text;
ALTER TABLE letter_clauses ADD COLUMN page_no integer; -- empty for Word and Excel files
CREATE INDEX letter_clauses_document ON letter_clauses (document_id) WHERE document_id IS NOT NULL;
