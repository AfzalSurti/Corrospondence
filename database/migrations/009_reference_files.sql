-- Files the user adds for one reply (earlier letters, approvals, site records ...), next to the files that came with the letter.
ALTER TABLE attachments ADD COLUMN is_reference boolean NOT NULL DEFAULT false;
