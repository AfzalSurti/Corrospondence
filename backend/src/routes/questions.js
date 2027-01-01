// "Ask the agreement": a question is stored and queued; the worker finds the clauses, lets the
// AI answer only from them and checks its quotes (ai-worker/questions.py).
import { Router } from 'express';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import { HttpError, forbidden, notFound } from '../lib/errors.js';
import { parseId } from '../middleware/auth.js';

export const questionsRouter = Router({ mergeParams: true });

const MAX_WAITING = 5; // per project, so nobody can fill the AI queue by accident
const FIELDS = `q.id, q.agreement_type, q.question, q.status, q.found, q.answer, q.sources, q.warnings, q.error,
  q.created_at, q.created_by, u.name AS created_by_name`;

questionsRouter.get('/questions', async (req, res) => {
  const { rows } = await query(
    `SELECT ${FIELDS} FROM questions q LEFT JOIN users u ON u.id = q.created_by
     WHERE q.project_id = $1 ORDER BY q.id DESC LIMIT 50`,
    [req.projectId],
  );
  res.json(rows);
});

questionsRouter.post('/questions', async (req, res) => {
  const body = z.object({
    question: z.string().trim().min(3, 'Write a question').max(1000),
    agreement_type: z.preprocess((v) => (v === '' ? null : v), z.enum(['client_ae', 'client_contractor', 'other']).nullable().optional()),
  }).parse(req.body);
  const id = await transaction(async (client) => {
    const { rows: busy } = await client.query(
      `SELECT count(*)::int AS n FROM questions WHERE project_id = $1 AND status = 'waiting'`, [req.projectId]);
    if (busy[0].n >= MAX_WAITING) throw new HttpError(429, 'Several questions are still being answered. Try again in a moment');
    const { rows } = await client.query(
      `INSERT INTO questions (project_id, agreement_type, question, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
      [req.projectId, body.agreement_type ?? null, body.question, req.user.id],
    );
    await client.query(`INSERT INTO jobs (type, project_id, payload) VALUES ('answer_question', $1, $2)`,
      [req.projectId, { question_id: rows[0].id, user_id: req.user.id }]);
    return rows[0].id;
  });
  const { rows } = await query(`SELECT ${FIELDS} FROM questions q LEFT JOIN users u ON u.id = q.created_by WHERE q.id = $1`, [id]);
  res.status(201).json(rows[0]);
});

questionsRouter.delete('/questions/:questionId', async (req, res) => {
  const { rows } = await query('SELECT id, created_by FROM questions WHERE id = $1 AND project_id = $2', [parseId(req.params.questionId), req.projectId]);
  if (!rows[0]) throw notFound('Question not found');
  if (req.user.role !== 'admin' && rows[0].created_by !== req.user.id) throw forbidden('Only the person who asked can delete a question');
  await query('DELETE FROM questions WHERE id = $1', [rows[0].id]);
  res.json({ ok: true });
});
