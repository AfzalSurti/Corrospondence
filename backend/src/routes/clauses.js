// Phase 2: page text, clauses, clause changes and "which clause applies".
// Mounted under /projects/:projectId, after the project permission check, so every
// query below also filters by req.projectId.
import { Router } from 'express';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import { badRequest, notFound } from '../lib/errors.js';
import { logActivity } from '../lib/activity.js';
import { parseId } from '../middleware/auth.js';

export const clausesRouter = Router({ mergeParams: true });

const AGREEMENT_TYPE = z.enum(['client_ae', 'client_contractor']);
const SOURCE = z.enum(['agreement', 'loa', 'part_2', 'part_1', 'corrigendum', 'schedule', 'other']);
const CHANGE_TYPE = z.enum(['replace', 'add_to', 'delete', 'new']);
const clauseNo = z.string().trim().regex(/^\d{1,3}(\.\d{1,3}){0,3}$/, 'Use a clause number like 14.1');
const optionalText = (max) => z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(max).nullable().optional());

async function agreementId(projectId, type, { create = false } = {}) {
  if (create) {
    const { rows } = await query(
      `INSERT INTO agreements (project_id, type) VALUES ($1, $2)
       ON CONFLICT (project_id, type) DO UPDATE SET type = EXCLUDED.type RETURNING id`,
      [projectId, type],
    );
    return rows[0].id;
  }
  const { rows } = await query('SELECT id FROM agreements WHERE project_id = $1 AND type = $2', [projectId, type]);
  return rows[0]?.id ?? null;
}

async function getClause(projectId, clauseId) {
  const { rows } = await query(
    `SELECT c.id, c.agreement_id, a.type AS agreement_type, c.document_id, d.file_name, d.volume_no,
            c.source, c.source_date, c.clause_no, c.title, c.text, c.page_from, c.page_to, c.found_by,
            c.created_at, c.updated_at
     FROM clauses c JOIN agreements a ON a.id = c.agreement_id
     LEFT JOIN documents d ON d.id = c.document_id
     WHERE c.id = $1 AND a.project_id = $2`,
    [clauseId, projectId],
  );
  if (!rows[0]) throw notFound('Clause not found');
  return rows[0];
}

async function getDocumentRow(projectId, documentId) {
  const { rows } = await query(
    `SELECT d.*, a.type AS agreement_type FROM documents d JOIN agreements a ON a.id = d.agreement_id WHERE d.id = $1 AND a.project_id = $2`,
    [documentId, projectId],
  );
  if (!rows[0]) throw notFound('Document not found');
  return rows[0];
}

// ---------- Pages ----------

clausesRouter.get('/documents/:documentId/pages/:pageNo', async (req, res) => {
  const doc = await getDocumentRow(req.projectId, parseId(req.params.documentId));
  const { rows } = await query(
    'SELECT page_no, text, method, ocr_confidence FROM pages WHERE document_id = $1 AND page_no = $2',
    [doc.id, parseId(req.params.pageNo)],
  );
  if (!rows[0]) throw notFound('This page has not been read yet');
  res.json({ ...rows[0], document_id: doc.id, file_name: doc.file_name, page_count: doc.page_count });
});

// Find a phrase in the read pages of this project's agreements.
clausesRouter.get('/pages/search', async (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 200);
  if (!q) return res.json([]);
  const { rows } = await query(
    `SELECT p.document_id, d.file_name, d.volume_no, a.type AS agreement_type, p.page_no,
            ts_headline('english', p.text, websearch_to_tsquery('english', $2),
                        'MaxFragments=2, MaxWords=25, MinWords=8, StartSel=«, StopSel=»') AS snippet
     FROM pages p JOIN documents d ON d.id = p.document_id JOIN agreements a ON a.id = d.agreement_id
     WHERE a.project_id = $1 AND p.search_index @@ websearch_to_tsquery('english', $2)
     ORDER BY ts_rank(p.search_index, websearch_to_tsquery('english', $2)) DESC, p.document_id, p.page_no
     LIMIT 50`,
    [req.projectId, q],
  );
  res.json(rows);
});

// Read a document again: from scratch (fresh) or only the clause finding.
clausesRouter.post('/documents/:documentId/read', async (req, res) => {
  const doc = await getDocumentRow(req.projectId, parseId(req.params.documentId));
  const { only_clauses: onlyClauses = false } = z.object({ only_clauses: z.boolean().optional() }).parse(req.body ?? {});
  if (onlyClauses && doc.agreement_type === 'other') throw badRequest('Only agreements have clauses');
  const job = await transaction(async (client) => {
    const { rows: busy } = await client.query(
      `SELECT id FROM jobs WHERE status IN ('waiting', 'running') AND type IN ('read_document', 'split_clauses')
       AND (payload->>'document_id')::bigint = $1`,
      [doc.id],
    );
    if (busy[0]) throw badRequest('This document is already being read');
    if (!onlyClauses) await client.query('DELETE FROM pages WHERE document_id = $1', [doc.id]);
    await client.query(`UPDATE documents SET status = 'uploaded', error = NULL WHERE id = $1`, [doc.id]);
    const { rows } = await client.query(
      `INSERT INTO jobs (type, project_id, payload) VALUES ($1, $2, $3) RETURNING id, type, status`,
      // fresh: really read it again, do not copy the pages of the same PDF in another project
      [onlyClauses ? 'split_clauses' : 'read_document', req.projectId, { document_id: doc.id, ...(onlyClauses ? {} : { fresh: true }) }],
    );
    await logActivity(
      { userId: req.user.id, projectId: req.projectId, action: onlyClauses ? 'clauses_refound' : 'document_reread',
        details: { document_id: doc.id, file_name: doc.file_name } },
      client,
    );
    return rows[0];
  });
  res.status(201).json(job);
});

// ---------- Clauses ----------

clausesRouter.get('/clauses', async (req, res) => {
  const filters = z
    .object({
      search: z.string().trim().max(200).optional(),
      clause_no: z.string().trim().max(20).optional(),
      agreement_type: AGREEMENT_TYPE.optional(),
      source: SOURCE.optional(),
      document_id: z.coerce.number().int().positive().optional(),
      offset: z.coerce.number().int().min(0).max(100000).default(0),
    })
    .parse(req.query);
  const where = ['a.project_id = $1'];
  const params = [req.projectId];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  if (filters.agreement_type) add('a.type = ?', filters.agreement_type);
  if (filters.source) add('c.source = ?', filters.source);
  if (filters.document_id) add('c.document_id = ?', filters.document_id);
  if (filters.clause_no) add("(c.clause_no = ? OR c.clause_no LIKE ? || '.%')", filters.clause_no);
  let rank = 'NULL::real';
  let snippet = 'left(c.text, 220)';
  if (filters.search) {
    params.push(filters.search);
    const q = `websearch_to_tsquery('english', $${params.length})`;
    where.push(`c.search_index @@ ${q}`);
    rank = `ts_rank(c.search_index, ${q})`;
    snippet = `ts_headline('english', c.text, ${q}, 'MaxFragments=2, MaxWords=30, MinWords=10, StartSel=«, StopSel=»')`;
  }
  params.push(filters.offset);
  const { rows } = await query(
    `SELECT c.id, a.type AS agreement_type, c.document_id, d.volume_no, c.source, c.source_date, c.clause_no,
            c.title, ${snippet} AS snippet, c.page_from, c.page_to, c.found_by, ${rank} AS rank,
            (SELECT count(*)::int FROM clause_changes cc WHERE cc.agreement_id = c.agreement_id
               AND cc.target_clause_no = c.clause_no AND cc.status = 'suggested') AS pending_changes,
            count(*) OVER ()::int AS total
     FROM clauses c JOIN agreements a ON a.id = c.agreement_id LEFT JOIN documents d ON d.id = c.document_id
     WHERE ${where.join(' AND ')}
     ORDER BY ${filters.search ? 'rank DESC,' : ''} a.type, d.volume_no NULLS LAST, c.document_id, c.seq NULLS LAST, c.id
     LIMIT 100 OFFSET $${params.length}`,
    params,
  );
  res.json({ total: rows[0]?.total ?? 0, clauses: rows.map(({ total, ...r }) => r) });
});

// The clause in force for one number, with its full history (docs/BACKBONE.md section 5).
clausesRouter.get('/clauses/in-force', async (req, res) => {
  const { agreement_type: type, clause_no: number } = z
    .object({ agreement_type: AGREEMENT_TYPE, clause_no: clauseNo })
    .parse(req.query);
  const id = await agreementId(req.projectId, type);
  if (!id) throw notFound('No agreement of this kind has been uploaded');
  const { rows } = await query('SELECT clause_in_force($1, $2) AS result', [id, number]);
  const result = rows[0].result;
  if (!result.found) throw notFound(`Clause ${number} was not found in this agreement`);
  res.json({ ...result, agreement_type: type });
});

clausesRouter.get('/clauses/:clauseId', async (req, res) => {
  const clause = await getClause(req.projectId, parseId(req.params.clauseId));
  const { rows: changes } = await query(
    `SELECT id, change_type, status, target_clause_no, evidence, old_clause_id, new_clause_id
     FROM clause_changes WHERE new_clause_id = $1 OR old_clause_id = $1 ORDER BY id`,
    [clause.id],
  );
  res.json({ ...clause, changes });
});

const clauseFields = {
  source: SOURCE,
  source_date: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()),
  clause_no: z.preprocess((v) => (v === '' ? null : v), clauseNo.nullable().optional()),
  title: optionalText(300),
  text: z.string().trim().min(1, 'Clause text is needed').max(100000),
  page_from: z.number().int().positive().nullable().optional(),
  page_to: z.number().int().positive().nullable().optional(),
};

// A clause typed by a user (e.g. where the reading missed one). Kept when the document is read again.
clausesRouter.post('/clauses', async (req, res) => {
  const body = z.object({ agreement_type: AGREEMENT_TYPE, document_id: z.number().int().positive().nullable().optional(), ...clauseFields }).parse(req.body);
  if (body.document_id) await getDocumentRow(req.projectId, body.document_id);
  const id = await agreementId(req.projectId, body.agreement_type, { create: true });
  const { rows } = await query(
    `INSERT INTO clauses (agreement_id, document_id, source, source_date, clause_no, title, text, page_from, page_to, found_by, seq)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'manual',
             (SELECT coalesce(max(seq), 0) + 1 FROM clauses WHERE agreement_id = $1))
     RETURNING id`,
    [id, body.document_id ?? null, body.source, body.source_date ?? null, body.clause_no ?? null, body.title ?? null,
      body.text, body.page_from ?? null, body.page_to ?? null],
  );
  await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'clause_added', details: { clause_id: rows[0].id, clause_no: body.clause_no } });
  res.status(201).json(await getClause(req.projectId, rows[0].id));
});

// Correcting a clause makes it "manual", so reading the document again keeps the correction.
clausesRouter.patch('/clauses/:clauseId', async (req, res) => {
  const clause = await getClause(req.projectId, parseId(req.params.clauseId));
  const body = z.object(clauseFields).partial().parse(req.body);
  const keys = Object.keys(body).filter((k) => body[k] !== undefined);
  if (!keys.length) throw badRequest('Nothing to change');
  await transaction(async (client) => {
    await client.query(
      `UPDATE clauses SET ${keys.map((k, i) => `${k} = $${i + 1}`).join(', ')}, found_by = 'manual', updated_at = now()
       WHERE id = $${keys.length + 1}`,
      [...keys.map((k) => body[k] ?? null), clause.id],
    );
    // A renumbered Part II / corrigendum clause changes the clause it applies to.
    if (body.clause_no !== undefined && body.clause_no !== clause.clause_no) {
      await client.query(
        `UPDATE clause_changes SET target_clause_no = $1 WHERE new_clause_id = $2 AND status = 'suggested'`,
        [body.clause_no, clause.id],
      );
    }
    await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'clause_corrected', details: { clause_id: clause.id, fields: keys } }, client);
  });
  res.json(await getClause(req.projectId, clause.id));
});

clausesRouter.delete('/clauses/:clauseId', async (req, res) => {
  const clause = await getClause(req.projectId, parseId(req.params.clauseId));
  await query('DELETE FROM clauses WHERE id = $1', [clause.id]);
  await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'clause_deleted', details: { clause_id: clause.id, clause_no: clause.clause_no } });
  res.json({ ok: true });
});

// ---------- Clause changes ----------

const CHANGE_SELECT = `
  SELECT cc.id, cc.change_type, cc.status, cc.target_clause_no, cc.evidence, cc.found_by, cc.confirmed_at,
         u.name AS confirmed_by_name, a.type AS agreement_type,
         n.id AS new_clause_id, n.source AS new_source, n.source_date AS new_source_date, n.title AS new_title,
         n.text AS new_text, n.page_from AS new_page_from, n.page_to AS new_page_to, n.document_id AS new_document_id,
         o.id AS old_clause_id, o.title AS old_title, o.text AS old_text, o.page_from AS old_page_from,
         o.page_to AS old_page_to, o.document_id AS old_document_id
  FROM clause_changes cc
  JOIN agreements a ON a.id = cc.agreement_id
  JOIN clauses n ON n.id = cc.new_clause_id
  -- The linked Part I clause, or else the Part I clause with the target number.
  LEFT JOIN clauses o ON o.id = coalesce(cc.old_clause_id,
    (SELECT x.id FROM clauses x WHERE x.agreement_id = cc.agreement_id AND x.source = 'part_1'
       AND x.clause_no = cc.target_clause_no ORDER BY x.document_id, x.seq LIMIT 1))
  LEFT JOIN users u ON u.id = cc.confirmed_by`;

clausesRouter.get('/clause-changes', async (req, res) => {
  const { status, agreement_type: type, offset, limit } = z
    .object({
      status: z.enum(['suggested', 'confirmed', 'rejected']).optional(),
      agreement_type: AGREEMENT_TYPE.optional(),
      offset: z.coerce.number().int().min(0).max(100000).default(0),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    })
    .parse(req.query);
  const params = [req.projectId];
  let where = 'a.project_id = $1';
  if (status) {
    params.push(status);
    where += ` AND cc.status = $${params.length}`;
  }
  if (type) {
    params.push(type);
    where += ` AND a.type = $${params.length}`;
  }
  // Each change carries two full clause texts, so they are sent a page at a time.
  const [{ rows: count }, { rows: changes }] = await Promise.all([
    query(`SELECT count(*)::int AS total FROM clause_changes cc JOIN agreements a ON a.id = cc.agreement_id WHERE ${where}`, params),
    query(
      // First choose the page, then fetch the long texts for those rows only.
      `WITH chosen AS (
         SELECT cc.id, row_number() OVER (ORDER BY a.type, CASE n.source WHEN 'part_2' THEN 1 ELSE 2 END,
                                          n.source_date NULLS LAST, n.document_id, n.seq, cc.id) AS place
         FROM clause_changes cc JOIN agreements a ON a.id = cc.agreement_id JOIN clauses n ON n.id = cc.new_clause_id
         WHERE ${where} ORDER BY place LIMIT $${params.length + 1} OFFSET $${params.length + 2})
       ${CHANGE_SELECT} JOIN chosen ON chosen.id = cc.id ORDER BY chosen.place`,
      [...params, limit, offset],
    ),
  ]);
  res.json({ total: count[0].total, changes });
});

async function getChange(projectId, changeId) {
  const { rows } = await query(`${CHANGE_SELECT} WHERE cc.id = $1 AND a.project_id = $2`, [changeId, projectId]);
  if (!rows[0]) throw notFound('Change not found');
  return rows[0];
}

// Confirm or reject a suggested change, and correct its type or target clause.
clausesRouter.patch('/clause-changes/:changeId', async (req, res) => {
  const change = await getChange(req.projectId, parseId(req.params.changeId));
  const body = z
    .object({
      status: z.enum(['suggested', 'confirmed', 'rejected']).optional(),
      change_type: CHANGE_TYPE.optional(),
      target_clause_no: clauseNo.optional(),
    })
    .parse(req.body);
  if (!Object.keys(body).length) throw badRequest('Nothing to change');
  const decided = body.status && body.status !== 'suggested';
  await query(
    `UPDATE clause_changes cc SET
       status = coalesce($1, status),
       change_type = coalesce($2, change_type),
       target_clause_no = coalesce($3, target_clause_no),
       old_clause_id = CASE WHEN $3::text IS NULL THEN old_clause_id ELSE
         (SELECT id FROM clauses WHERE agreement_id = cc.agreement_id AND source = 'part_1' AND clause_no = $3
          ORDER BY document_id, seq LIMIT 1) END,
       confirmed_by = CASE WHEN $1::text IS NULL THEN confirmed_by WHEN $4 THEN $5::bigint ELSE NULL END,
       confirmed_at = CASE WHEN $1::text IS NULL THEN confirmed_at WHEN $4 THEN now() ELSE NULL END
     WHERE id = $6`,
    [body.status ?? null, body.change_type ?? null, body.target_clause_no ?? null, Boolean(decided), req.user.id, change.id],
  );
  await logActivity({
    userId: req.user.id, projectId: req.projectId, action: 'clause_change_updated',
    details: { change_id: change.id, clause_no: body.target_clause_no ?? change.target_clause_no, ...body },
  });
  res.json(await getChange(req.projectId, change.id));
});

// Confirm many at once, e.g. every Part II replacement after checking a sample.
clausesRouter.post('/clause-changes/bulk', async (req, res) => {
  const { ids, status } = z
    .object({ ids: z.array(z.number().int().positive()).min(1).max(1000), status: z.enum(['confirmed', 'rejected']) })
    .parse(req.body);
  const { rowCount } = await query(
    `UPDATE clause_changes cc SET status = $1, confirmed_by = $2, confirmed_at = now()
     FROM agreements a WHERE a.id = cc.agreement_id AND a.project_id = $3 AND cc.id = ANY($4::bigint[])`,
    [status, req.user.id, req.projectId, ids],
  );
  await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'clause_changes_bulk', details: { status, count: rowCount } });
  res.json({ updated: rowCount });
});

// A change the reading missed, added and confirmed by a user.
clausesRouter.post('/clause-changes', async (req, res) => {
  const body = z
    .object({ new_clause_id: z.number().int().positive(), target_clause_no: clauseNo, change_type: CHANGE_TYPE })
    .parse(req.body);
  const clause = await getClause(req.projectId, body.new_clause_id);
  const { rows } = await query(
    `INSERT INTO clause_changes (agreement_id, old_clause_id, new_clause_id, target_clause_no, change_type, status,
                                 evidence, found_by, confirmed_by, confirmed_at)
     VALUES ($1, (SELECT id FROM clauses WHERE agreement_id = $1 AND source = 'part_1' AND clause_no = $3
                  ORDER BY document_id, seq LIMIT 1),
             $2, $3, $4, 'confirmed', 'Added by a user', 'manual', $5, now())
     RETURNING id`,
    [clause.agreement_id, clause.id, body.target_clause_no, body.change_type, req.user.id],
  );
  await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'clause_change_added', details: { change_id: rows[0].id, clause_no: body.target_clause_no } });
  res.status(201).json(await getChange(req.projectId, rows[0].id));
});
