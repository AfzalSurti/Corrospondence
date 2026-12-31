// Deadlines: dates by which something must be done. Typed by a user, or suggested by the
// worker from a clause's time limit (a suggestion counts only after a person confirms it).
import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { badRequest, notFound } from '../lib/errors.js';
import { logActivity } from '../lib/activity.js';
import { parseId } from '../middleware/auth.js';

export const deadlinesRouter = Router({ mergeParams: true }); // inside one project
export const allDeadlinesRouter = Router(); // every project the user may open

// The server clock is UTC; "today" for the users is the date in India.
export const TODAY_SQL = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;

const nullIfEmpty = (v) => (typeof v === 'string' && v.trim() === '' ? null : v);
const isRealDate = (v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const dueDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date').refine(isRealDate, 'This date does not exist');
const title = z.string().trim().min(1, 'Write what must be done').max(500);
const clauseNo = z.preprocess(nullIfEmpty, z.string().trim().max(20).nullable().optional());

const SELECT = `
  SELECT d.id, d.project_id, d.incoming_id, d.kind, d.title, d.due_date, d.agreement_type, d.clause_no, d.evidence,
         d.status, d.closed_at, d.created_at, i.subject AS incoming_subject, i.reference_no AS incoming_reference,
         cu.name AS created_by_name, du.name AS closed_by_name
  FROM deadlines d
  LEFT JOIN incoming i ON i.id = d.incoming_id
  LEFT JOIN users cu ON cu.id = d.created_by
  LEFT JOIN users du ON du.id = d.closed_by`;

async function getDeadline(projectId, id) {
  const { rows } = await query(`${SELECT} WHERE d.id = $1 AND d.project_id = $2`, [id, projectId]);
  if (!rows[0]) throw notFound('Deadline not found');
  return rows[0];
}

// For the first page: open deadlines that are late or due within 14 days, over all projects.
allDeadlinesRouter.get('/', async (req, res) => {
  const { rows } = await query(
    `SELECT d.id, d.project_id, d.incoming_id, d.title, d.due_date, d.clause_no,
            coalesce(p.name, p.code, left(p.name_of_work, 80), 'Project ' || p.id) AS project_name
     FROM deadlines d JOIN projects p ON p.id = d.project_id
     WHERE d.status = 'open' AND d.due_date <= ${TODAY_SQL} + 14
       AND ($1 OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = $2))
     ORDER BY d.due_date, d.id LIMIT 100`,
    [req.user.role === 'admin', req.user.id],
  );
  res.json(rows);
});

deadlinesRouter.get('/deadlines', async (req, res) => {
  const { incoming_id: incomingId } = z.object({ incoming_id: z.coerce.number().int().positive().optional() }).parse(req.query);
  // Everything still open, and the 100 closed last.
  const { rows } = await query(
    `(${SELECT} WHERE d.project_id = $1 AND ($2::bigint IS NULL OR d.incoming_id = $2) AND d.status IN ('suggested', 'open')
      ORDER BY d.due_date, d.id)
     UNION ALL
     (${SELECT} WHERE d.project_id = $1 AND ($2::bigint IS NULL OR d.incoming_id = $2) AND d.status = 'done'
      ORDER BY d.closed_at DESC NULLS LAST LIMIT 100)`,
    [req.projectId, incomingId ?? null],
  );
  res.json(rows);
});

deadlinesRouter.post('/deadlines', async (req, res) => {
  const body = z.object({
    title, due_date: dueDate, clause_no: clauseNo,
    kind: z.enum(['reply', 'action']).default('action'),
    incoming_id: z.number().int().positive().nullable().optional(),
  }).parse(req.body);
  if (body.incoming_id) {
    const { rowCount } = await query('SELECT 1 FROM incoming WHERE id = $1 AND project_id = $2', [body.incoming_id, req.projectId]);
    if (!rowCount) throw notFound('Incoming letter not found');
  } else if (body.kind === 'reply') throw badRequest('Choose the letter to reply to');
  const { rows } = await query(
    `INSERT INTO deadlines (project_id, incoming_id, kind, title, due_date, clause_no, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [req.projectId, body.incoming_id ?? null, body.kind, body.title, body.due_date, body.clause_no ?? null, req.user.id],
  );
  await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'deadline_added', details: { deadline_id: rows[0].id, title: body.title, due_date: body.due_date } });
  res.status(201).json(await getDeadline(req.projectId, rows[0].id));
});

// Confirm a suggestion (status open), correct it, mark it done, or dismiss it.
deadlinesRouter.patch('/deadlines/:deadlineId', async (req, res) => {
  const deadline = await getDeadline(req.projectId, parseId(req.params.deadlineId));
  const body = z.object({
    title: title.optional(), due_date: dueDate.optional(), clause_no: clauseNo,
    status: z.enum(['open', 'done', 'dismissed']).optional(),
  }).parse(req.body);
  const keys = Object.keys(body).filter((k) => body[k] !== undefined);
  if (!keys.length) throw badRequest('Nothing to change');
  const sets = keys.map((k, i) => `${k} = $${i + 1}`);
  const values = keys.map((k) => body[k]);
  if (body.status === 'open') sets.push('closed_by = NULL', 'closed_at = NULL');
  else if (body.status) {
    values.push(req.user.id);
    sets.push(`closed_by = $${values.length}`, 'closed_at = now()');
  }
  await query(`UPDATE deadlines SET ${sets.join(', ')} WHERE id = $${values.length + 1}`, [...values, deadline.id]);
  await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'deadline_updated', details: { deadline_id: deadline.id, title: deadline.title, ...body } });
  res.json(await getDeadline(req.projectId, deadline.id));
});

deadlinesRouter.delete('/deadlines/:deadlineId', async (req, res) => {
  const deadline = await getDeadline(req.projectId, parseId(req.params.deadlineId));
  await query('DELETE FROM deadlines WHERE id = $1', [deadline.id]);
  await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'deadline_deleted', details: { title: deadline.title, due_date: deadline.due_date } });
  res.json({ ok: true });
});
