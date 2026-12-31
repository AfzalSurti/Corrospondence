// Phases 3-4: incoming letters, AI drafts, editing, approval, issue, Word file, register.
// Mounted under /projects/:projectId after the permission check.
//
// The system never sends a letter. "Issue" only gives the letter its number and date
// and puts it in the register; the user sends the Word file themselves.
import { Router } from 'express';
import express from 'express';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import { config } from '../config.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';
import { logActivity } from '../lib/activity.js';
import { buildLetterDocx } from '../lib/word.js';
import { parseId } from '../middleware/auth.js';

export const lettersRouter = Router({ mergeParams: true });

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const PARTY = z.enum(['authority', 'contractor', 'other']);
const AGREEMENT_TYPE = z.enum(['client_ae', 'client_contractor']);
const nullIfEmpty = (v) => (typeof v === 'string' && v.trim() === '' ? null : v);
const text = (max) => z.preprocess(nullIfEmpty, z.string().trim().max(max).nullable().optional());
const date = z.preprocess(nullIfEmpty, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date').nullable().optional());

// ---------- Incoming letters ----------

const incomingSchema = z.object({
  from_party: z.preprocess(nullIfEmpty, PARTY.nullable().optional()),
  sender_name: text(300),
  subject: text(1000),
  body: text(100000),
  reference_no: text(300),
  letter_date: date,
  received_date: date,
  agreement_type: z.preprocess(nullIfEmpty, AGREEMENT_TYPE.nullable().optional()),
});

async function getIncoming(projectId, incomingId) {
  const { rows } = await query('SELECT * FROM incoming WHERE id = $1 AND project_id = $2', [incomingId, projectId]);
  if (!rows[0]) throw notFound('Incoming letter not found');
  const { search_index: _, ...incoming } = rows[0]; // the search column is for the database only
  return incoming;
}

lettersRouter.get('/incoming', async (req, res) => {
  const { rows } = await query(
    `SELECT i.id, i.from_party, i.sender_name, i.subject, i.reference_no, i.letter_date, i.received_date, i.created_at,
            (SELECT count(*)::int FROM attachments t WHERE t.incoming_id = i.id) AS attachment_count,
            (SELECT json_agg(json_build_object('id', l.id, 'status', l.status, 'letter_no', l.letter_no) ORDER BY l.id)
               FROM letters l WHERE l.incoming_id = i.id) AS replies
     FROM incoming i WHERE i.project_id = $1 ORDER BY coalesce(i.received_date, i.letter_date, i.created_at::date) DESC, i.id DESC`,
    [req.projectId],
  );
  res.json(rows);
});

lettersRouter.post('/incoming', async (req, res) => {
  const body = incomingSchema.parse(req.body);
  if (!body.subject && !body.body) throw badRequest('Enter at least the subject or the text of the letter');
  const { rows } = await query(
    `INSERT INTO incoming (project_id, from_party, sender_name, subject, body, reference_no, letter_date, received_date,
                           agreement_type, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [req.projectId, body.from_party ?? null, body.sender_name ?? null, body.subject ?? null, body.body ?? null,
      body.reference_no ?? null, body.letter_date ?? null, body.received_date ?? null, body.agreement_type ?? null, req.user.id],
  );
  await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'incoming_added', details: { incoming_id: rows[0].id, subject: body.subject } });
  res.status(201).json(await incomingDetails(req.projectId, rows[0].id));
});

async function incomingDetails(projectId, incomingId) {
  const incoming = await getIncoming(projectId, incomingId);
  const [{ rows: attachments }, { rows: replies }] = await Promise.all([
    query(`SELECT id, file_name, size_bytes, status, left(text, 400) AS preview, created_at
           FROM attachments WHERE incoming_id = $1 ORDER BY id`, [incomingId]),
    query(`SELECT id, status, letter_no, subject, created_at FROM letters WHERE incoming_id = $1 ORDER BY id`, [incomingId]),
  ]);
  return { ...incoming, attachments, replies };
}

lettersRouter.get('/incoming/:incomingId', async (req, res) => {
  res.json(await incomingDetails(req.projectId, parseId(req.params.incomingId)));
});

lettersRouter.patch('/incoming/:incomingId', async (req, res) => {
  const incoming = await getIncoming(req.projectId, parseId(req.params.incomingId));
  const body = incomingSchema.parse(req.body);
  const keys = Object.keys(body).filter((k) => body[k] !== undefined);
  if (keys.length) {
    await query(
      `UPDATE incoming SET ${keys.map((k, i) => `${k} = $${i + 1}`).join(', ')} WHERE id = $${keys.length + 1}`,
      [...keys.map((k) => body[k]), incoming.id],
    );
  }
  res.json(await incomingDetails(req.projectId, incoming.id));
});

lettersRouter.delete('/incoming/:incomingId', async (req, res) => {
  const incoming = await getIncoming(req.projectId, parseId(req.params.incomingId));
  const { rows: files } = await query('SELECT storage_path FROM attachments WHERE incoming_id = $1', [incoming.id]);
  await query('DELETE FROM incoming WHERE id = $1', [incoming.id]);
  await Promise.all(files.map((f) => fsp.rm(path.join(config.storageDir, f.storage_path), { force: true })));
  await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'incoming_deleted', details: { incoming_id: incoming.id } });
  res.json({ ok: true });
});

// Attachments are small PDFs (up to 25 MB), sent in one request with the file name in a header.
lettersRouter.post(
  '/incoming/:incomingId/attachments',
  express.raw({ type: 'application/pdf', limit: MAX_ATTACHMENT_BYTES }),
  async (req, res) => {
    const incoming = await getIncoming(req.projectId, parseId(req.params.incomingId));
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw badRequest('Empty file');
    if (!req.body.subarray(0, 1024).includes('%PDF-')) throw badRequest('This file is not a PDF');
    const rawName = decodeURIComponent(String(req.get('X-File-Name') || 'attachment.pdf'));
    const fileName = path.basename(rawName.replace(/\\/g, '/')).replace(/[\u0000-\u001f]/g, '').slice(0, 255) || 'attachment.pdf';
    const relPath = path.posix.join('files', String(req.projectId), 'attachments', `${crypto.randomUUID()}.pdf`);
    const full = path.join(config.storageDir, relPath);
    await fsp.mkdir(path.dirname(full), { recursive: true });
    await fsp.writeFile(full, req.body);
    const row = await transaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO attachments (incoming_id, file_name, storage_path, size_bytes) VALUES ($1, $2, $3, $4)
         RETURNING id, file_name, size_bytes, status, created_at`,
        [incoming.id, fileName, relPath, req.body.length],
      );
      await client.query(`INSERT INTO jobs (type, project_id, payload) VALUES ('read_attachment', $1, $2)`,
        [req.projectId, { attachment_id: rows[0].id }]);
      return rows[0];
    }).catch(async (error) => {
      await fsp.rm(full, { force: true });
      throw error;
    });
    res.status(201).json(row);
  },
);

async function getAttachment(projectId, attachmentId) {
  const { rows } = await query(
    `SELECT t.* FROM attachments t JOIN incoming i ON i.id = t.incoming_id WHERE t.id = $1 AND i.project_id = $2`,
    [attachmentId, projectId],
  );
  if (!rows[0]) throw notFound('Attachment not found');
  return rows[0];
}

lettersRouter.get('/attachments/:attachmentId/file', async (req, res) => {
  const a = await getAttachment(req.projectId, parseId(req.params.attachmentId));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(a.file_name)}`);
  res.sendFile(path.join(config.storageDir, a.storage_path));
});

lettersRouter.delete('/attachments/:attachmentId', async (req, res) => {
  const a = await getAttachment(req.projectId, parseId(req.params.attachmentId));
  await query('DELETE FROM attachments WHERE id = $1', [a.id]);
  await fsp.rm(path.join(config.storageDir, a.storage_path), { force: true });
  res.json({ ok: true });
});

// ---------- Letters ----------

async function getLetter(projectId, letterId) {
  const { rows } = await query('SELECT * FROM letters WHERE id = $1 AND project_id = $2', [letterId, projectId]);
  if (!rows[0]) throw notFound('Letter not found');
  return rows[0];
}

async function queueDraft(client, projectId, letterId, userId) {
  const { rows: busy } = await client.query(
    `SELECT id FROM jobs WHERE type = 'draft_letter' AND status IN ('waiting', 'running')
     AND (payload->>'letter_id')::bigint = $1`,
    [letterId],
  );
  if (busy[0]) throw badRequest('A draft for this letter is already being written');
  const { rows } = await client.query(
    `INSERT INTO jobs (type, project_id, payload) VALUES ('draft_letter', $1, $2) RETURNING id, status`,
    [projectId, { letter_id: letterId, user_id: userId }],
  );
  return rows[0];
}

const newLetterSchema = z.object({
  incoming_id: z.number().int().positive().nullable().optional(),
  to_party: z.preprocess(nullIfEmpty, PARTY.nullable().optional()),
  agreement_type: z.preprocess(nullIfEmpty, AGREEMENT_TYPE.nullable().optional()),
  subject: text(1000),
  instructions: text(4000),
  body: text(100000),
  draft_with_ai: z.boolean().default(true),
});

// New letter: either an AI draft (a reply to an incoming letter) or written by hand.
lettersRouter.post('/letters', async (req, res) => {
  const body = newLetterSchema.parse(req.body);
  let incoming = null;
  if (body.incoming_id) incoming = await getIncoming(req.projectId, body.incoming_id);
  if (body.draft_with_ai && !incoming && !body.instructions) {
    throw badRequest('For an AI draft, choose the incoming letter to reply to or write instructions');
  }
  const toParty = body.to_party ?? (incoming?.from_party === 'other' ? 'other' : incoming?.from_party) ?? null;
  const agreementType = body.agreement_type ?? incoming?.agreement_type
    ?? (toParty === 'authority' ? 'client_ae' : 'client_contractor');

  const result = await transaction(async (client) => {
    const { rows: parties } = await client.query(
      `SELECT type, name, addresses, contact_person, designation FROM parties WHERE project_id = $1`, [req.projectId]);
    const party = parties.find((p) => p.type === toParty) ?? {};
    const firm = parties.find((p) => p.type === 'ae_firm') ?? {};
    const subject = body.subject ?? (incoming?.subject ? `Reply: ${incoming.subject}` : null);
    const { rows } = await client.query(
      `INSERT INTO letters (project_id, incoming_id, to_party, agreement_type, subject, instructions, created_by,
                            to_name, to_address, kind_attention, signatory_name, signatory_designation)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [req.projectId, incoming?.id ?? null, toParty, agreementType, body.draft_with_ai ? body.subject ?? null : subject,
        body.instructions ?? null, req.user.id, party.name ?? null, party.addresses ?? null,
        party.contact_person ? [party.contact_person, party.designation].filter(Boolean).join(', ') : null,
        firm.contact_person ?? null, firm.designation ?? null],
    );
    const letterId = rows[0].id;
    let job = null;
    if (body.draft_with_ai) {
      job = await queueDraft(client, req.projectId, letterId, req.user.id);
    } else {
      await client.query(
        `INSERT INTO letter_versions (letter_id, version_no, body, created_by, made_by_ai) VALUES ($1, 1, $2, $3, false)`,
        [letterId, body.body ?? '', req.user.id],
      );
    }
    await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'letter_created', details: { letter_id: letterId, ai: body.draft_with_ai } }, client);
    return { id: letterId, job };
  });
  res.status(201).json(result);
});

async function letterDetails(projectId, letterId) {
  const letter = await getLetter(projectId, letterId);
  const [{ rows: versions }, { rows: references }, { rows: jobs }] = await Promise.all([
    query(
      `SELECT v.id, v.version_no, v.body, v.made_by_ai, v.created_at, u.name AS created_by_name
       FROM letter_versions v LEFT JOIN users u ON u.id = v.created_by WHERE v.letter_id = $1 ORDER BY v.version_no DESC`,
      [letterId],
    ),
    query('SELECT id, order_no, reference_text FROM letter_references WHERE letter_id = $1 ORDER BY order_no', [letterId]),
    query(
      `SELECT id, status, progress, message, error, updated_at FROM jobs
       WHERE type = 'draft_letter' AND (payload->>'letter_id')::bigint = $1 ORDER BY id DESC LIMIT 1`,
      [letterId],
    ),
  ]);
  const latest = versions[0] ?? null;
  const { rows: clauses } = latest
    ? await query(
      `SELECT lc.id, lc.clause_id, lc.clause_no, lc.quoted_text, lc.quote_matches, lc.problem,
              c.page_from, c.page_to, c.document_id, c.source
       FROM letter_clauses lc LEFT JOIN clauses c ON c.id = lc.clause_id
       WHERE lc.letter_version_id = $1 ORDER BY lc.id`,
      [latest.id],
    )
    : { rows: [] };
  const incoming = letter.incoming_id ? await getIncoming(projectId, letter.incoming_id) : null;
  return {
    ...letter,
    body: latest?.body ?? '',
    version_no: latest?.version_no ?? 0,
    versions: versions.map(({ body, ...v }) => ({ ...v, preview: body.slice(0, 160) })),
    references,
    clauses,
    incoming,
    job: jobs[0] ?? null,
  };
}

lettersRouter.get('/letters', async (req, res) => {
  const { status, q } = z
    .object({ status: z.enum(['draft', 'approved', 'issued']).optional(), q: z.string().trim().max(200).optional() })
    .parse(req.query);
  res.json(await registerRows(req.projectId, { status, q }));
});

async function registerRows(projectId, { status, q } = {}) {
  const params = [projectId];
  let where = 'l.project_id = $1';
  if (status) {
    params.push(status);
    where += ` AND l.status = $${params.length}`;
  }
  if (q) {
    params.push(`%${q}%`);
    where += ` AND (l.subject ILIKE $${params.length} OR l.letter_no ILIKE $${params.length} OR i.reference_no ILIKE $${params.length})`;
  }
  const { rows } = await query(
    `SELECT l.id, l.letter_no, l.letter_date, l.to_party, l.to_name, l.subject, l.status, l.created_at, l.issued_at,
            jsonb_array_length(l.warnings) AS warning_count,
            i.id AS incoming_id, i.reference_no AS incoming_reference, i.letter_date AS incoming_date,
            u.name AS created_by_name, iu.name AS issued_by_name,
            (SELECT status FROM jobs j WHERE j.type = 'draft_letter' AND (j.payload->>'letter_id')::bigint = l.id
              ORDER BY j.id DESC LIMIT 1) AS draft_job_status
     FROM letters l LEFT JOIN incoming i ON i.id = l.incoming_id
     LEFT JOIN users u ON u.id = l.created_by LEFT JOIN users iu ON iu.id = l.issued_by
     WHERE ${where}
     ORDER BY (l.status = 'issued') DESC, l.letter_date DESC NULLS LAST, l.id DESC`,
    params,
  );
  return rows;
}

// The letter register as a spreadsheet (CSV opens in Excel).
lettersRouter.get('/letters/register.csv', async (req, res) => {
  const rows = await registerRows(req.projectId);
  const { rows: project } = await query('SELECT code, name FROM projects WHERE id = $1', [req.projectId]);
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(s)) s = `'${s}`; // stop Excel from running a formula
    return `"${s.replace(/"/g, '""')}"`;
  };
  const header = ['Letter No.', 'Date', 'To', 'Subject', 'Status', 'In reply to (their ref.)', 'Their date', 'Prepared by', 'Issued by'];
  const lines = rows.map((r) => [r.letter_no, r.letter_date, r.to_name || r.to_party, r.subject, r.status,
    r.incoming_reference, r.incoming_date, r.created_by_name, r.issued_by_name].map(cell).join(','));
  const name = `letter-register-${(project[0]?.code || project[0]?.name || req.projectId).toString().replace(/[^\w-]+/g, '_')}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send('\uFEFF' + [header.map(cell).join(','), ...lines].join('\r\n'));
});

// The next free letter number from the project's pattern, e.g. "ABC/AE/{seq}" -> "ABC/AE/007".
async function nextLetterNumber(client, projectId) {
  const { rows } = await client.query('SELECT code, letter_no_format FROM projects WHERE id = $1', [projectId]);
  const p = rows[0];
  const format = p.letter_no_format || (p.code ? `${p.code}/AE/{seq}` : 'AE/{seq}');
  const { rows: issued } = await client.query(
    `SELECT letter_no FROM letters WHERE project_id = $1 AND letter_no IS NOT NULL`, [projectId]);
  const used = new Set(issued.map((r) => r.letter_no));
  for (let seq = issued.length + 1; ; seq++) {
    const number = String(seq).padStart(3, '0');
    let candidate = format.replaceAll('{seq}', number).replaceAll('{year}', String(new Date().getFullYear()));
    if (!format.includes('{seq}')) candidate = `${candidate}/${number}`;
    if (!used.has(candidate)) return candidate;
  }
}

lettersRouter.get('/letters/next-number', async (req, res) => {
  res.json({ letter_no: await nextLetterNumber({ query }, req.projectId) });
});

lettersRouter.get('/letters/:letterId', async (req, res) => {
  res.json(await letterDetails(req.projectId, parseId(req.params.letterId)));
});

const editSchema = z.object({
  subject: text(1000),
  to_party: z.preprocess(nullIfEmpty, PARTY.nullable().optional()),
  to_name: text(500),
  to_address: text(4000),
  kind_attention: text(500),
  signatory_name: text(200),
  signatory_designation: text(200),
  copy_to: text(4000),
  letter_date: date,
  instructions: text(4000),
  body: z.string().max(100000).optional(),
  references: z.array(z.string().trim().min(1).max(1000)).max(20).optional(),
  warnings: z.array(z.string().max(1000)).max(100).optional(),
});
const LETTER_FIELDS = ['subject', 'to_party', 'to_name', 'to_address', 'kind_attention', 'signatory_name',
  'signatory_designation', 'copy_to', 'letter_date', 'instructions'];

// Editing. A changed body becomes a new version; earlier versions are kept.
lettersRouter.patch('/letters/:letterId', async (req, res) => {
  const letter = await getLetter(req.projectId, parseId(req.params.letterId));
  if (letter.status === 'issued') throw badRequest('An issued letter cannot be changed');
  const body = editSchema.parse(req.body);
  await transaction(async (client) => {
    const keys = LETTER_FIELDS.filter((k) => body[k] !== undefined);
    const sets = keys.map((k, i) => `${k} = $${i + 1}`);
    const values = keys.map((k) => body[k]);
    if (body.warnings) {
      values.push(JSON.stringify(body.warnings));
      sets.push(`warnings = $${values.length}::jsonb`);
    }
    // Editing an approved letter sends it back to draft.
    sets.push(`status = 'draft'`, 'approved_by = NULL', 'approved_at = NULL', 'updated_at = now()');
    values.push(letter.id);
    await client.query(`UPDATE letters SET ${sets.join(', ')} WHERE id = $${values.length}`, values);

    if (body.body !== undefined) {
      const { rows } = await client.query(
        'SELECT version_no, body FROM letter_versions WHERE letter_id = $1 ORDER BY version_no DESC LIMIT 1', [letter.id]);
      if (!rows[0] || rows[0].body !== body.body) {
        await client.query(
          `INSERT INTO letter_versions (letter_id, version_no, body, created_by, made_by_ai) VALUES ($1, $2, $3, $4, false)`,
          [letter.id, (rows[0]?.version_no ?? 0) + 1, body.body, req.user.id],
        );
      }
    }
    if (body.references) {
      await client.query('DELETE FROM letter_references WHERE letter_id = $1', [letter.id]);
      for (const [i, ref] of body.references.entries()) {
        await client.query('INSERT INTO letter_references (letter_id, order_no, reference_text) VALUES ($1, $2, $3)', [letter.id, i + 1, ref]);
      }
    }
    await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'letter_edited', details: { letter_id: letter.id, fields: Object.keys(body) } }, client);
  });
  res.json(await letterDetails(req.projectId, letter.id));
});

// Ask the AI for a new draft (kept as a new version), optionally with new instructions.
lettersRouter.post('/letters/:letterId/redraft', async (req, res) => {
  const letter = await getLetter(req.projectId, parseId(req.params.letterId));
  if (letter.status !== 'draft') throw badRequest('Only a draft can be written again');
  const { instructions } = z.object({ instructions: text(4000) }).parse(req.body ?? {});
  const job = await transaction(async (client) => {
    if (instructions !== undefined) {
      await client.query('UPDATE letters SET instructions = $1, updated_at = now() WHERE id = $2', [instructions, letter.id]);
    }
    return queueDraft(client, req.projectId, letter.id, req.user.id);
  });
  res.status(201).json({ job });
});

lettersRouter.post('/letters/:letterId/approve', async (req, res) => {
  const letter = await getLetter(req.projectId, parseId(req.params.letterId));
  if (letter.status !== 'draft') throw badRequest('Only a draft can be approved');
  const { rowCount } = await query('SELECT 1 FROM letter_versions WHERE letter_id = $1', [letter.id]);
  if (!rowCount) throw badRequest('The letter has no text yet');
  await query(
    `UPDATE letters SET status = 'approved', approved_by = $1, approved_at = now(), updated_at = now() WHERE id = $2`,
    [req.user.id, letter.id],
  );
  await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'letter_approved', details: { letter_id: letter.id } });
  res.json(await letterDetails(req.projectId, letter.id));
});

lettersRouter.post('/letters/:letterId/reopen', async (req, res) => {
  const letter = await getLetter(req.projectId, parseId(req.params.letterId));
  if (letter.status !== 'approved') throw badRequest('Only an approved letter can be reopened');
  await query(`UPDATE letters SET status = 'draft', approved_by = NULL, approved_at = NULL, updated_at = now() WHERE id = $1`, [letter.id]);
  res.json(await letterDetails(req.projectId, letter.id));
});

// Issue: the letter gets its number and date and goes into the register. It is never sent by the system.
lettersRouter.post('/letters/:letterId/issue', async (req, res) => {
  const letterId = parseId(req.params.letterId);
  const body = z.object({ letter_no: text(200), letter_date: date }).parse(req.body ?? {});
  await transaction(async (client) => {
    // Lock the project's letters so two people can't take the same number at once.
    await client.query('SELECT id FROM projects WHERE id = $1 FOR UPDATE', [req.projectId]);
    const { rows } = await client.query('SELECT * FROM letters WHERE id = $1 AND project_id = $2', [letterId, req.projectId]);
    const letter = rows[0];
    if (!letter) throw notFound('Letter not found');
    if (letter.status !== 'approved') throw badRequest('Approve the letter before issuing it');
    const letterNo = body.letter_no ?? (await nextLetterNumber(client, req.projectId));
    const { rows: same } = await client.query(
      'SELECT id FROM letters WHERE project_id = $1 AND letter_no = $2 AND id <> $3', [req.projectId, letterNo, letterId]);
    if (same[0]) throw new HttpError(409, `Letter number ${letterNo} is already used in this project`);
    await client.query(
      `UPDATE letters SET status = 'issued', letter_no = $1, letter_date = coalesce($2, letter_date, current_date),
              issued_by = $3, issued_at = now(), updated_at = now() WHERE id = $4`,
      [letterNo, body.letter_date ?? null, req.user.id, letterId],
    );
    if (letter.incoming_id) {
      // "Reply by" dates are met by issuing the reply; other deadlines are closed by a person.
      await client.query(
        `UPDATE deadlines SET status = 'done', closed_by = $1, closed_at = now()
         WHERE incoming_id = $2 AND kind = 'reply' AND status = 'open'`, [req.user.id, letter.incoming_id]);
    }
    await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'letter_issued', details: { letter_id: letterId, letter_no: letterNo } }, client);
  });
  res.json(await letterDetails(req.projectId, letterId));
});

lettersRouter.delete('/letters/:letterId', async (req, res) => {
  const letter = await getLetter(req.projectId, parseId(req.params.letterId));
  if (letter.status === 'issued') throw badRequest('An issued letter stays in the register and cannot be deleted');
  await query('DELETE FROM letters WHERE id = $1', [letter.id]);
  await query(`DELETE FROM jobs WHERE type = 'draft_letter' AND status = 'waiting' AND (payload->>'letter_id')::bigint = $1`, [letter.id]);
  await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'letter_deleted', details: { letter_id: letter.id } });
  res.json({ ok: true });
});

lettersRouter.get('/letters/:letterId/word', async (req, res) => {
  const details = await letterDetails(req.projectId, parseId(req.params.letterId));
  const [{ rows: project }, { rows: firm }] = await Promise.all([
    query('SELECT name, name_of_work, code FROM projects WHERE id = $1', [req.projectId]),
    query(`SELECT name, addresses, email FROM parties WHERE project_id = $1 AND type = 'ae_firm'`, [req.projectId]),
  ]);
  const buffer = await buildLetterDocx({
    letter: details, body: details.body, references: details.references, project: project[0], aeFirm: firm[0],
  });
  const base = (details.letter_no || `draft-${details.id}-v${details.version_no}`).replace(/[^\w.-]+/g, '_');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.setHeader('Content-Disposition', `attachment; filename="${base}.docx"`);
  res.send(buffer);
});
