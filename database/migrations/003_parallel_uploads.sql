-- Uploads: several parts at once, and continuing an upload after the browser was closed.

-- Which parts (0, 1, 2, ...) have arrived, and how large a part is for this upload.
-- Uploads already in progress used 8 MB parts sent in order, so theirs can be worked out.
ALTER TABLE uploads ADD COLUMN part_bytes integer NOT NULL DEFAULT 8388608;
ALTER TABLE uploads ADD COLUMN parts integer[] NOT NULL DEFAULT '{}';
UPDATE uploads SET parts = ARRAY(
  SELECT generate_series(0, ceil(received_bytes / 8388608.0)::integer - 1));

-- Tells apart two files with the same name and size (the browser sends the file's date).
ALTER TABLE uploads ADD COLUMN file_key text;
