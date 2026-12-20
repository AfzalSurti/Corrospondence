// Admin-only requests: users, project members, activity log, AI usage.
import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { HttpError, notFound } from '../lib/errors.js';
import { hashPassword, MIN_PASSWORD_LENGTH } from '../lib/passwords.js';
import { logActivity } from '../lib/activity.js';
import { parseId, requireAdmin, requireLogin } from '../middleware/auth.js';

export const adminRouter = Router();
adminRouter.use(requireLogin, requireAdmin);

const password = z.string().min(MIN_PASSWORD_LENGTH, `Password needs at least ${MIN_PASSWORD_LENGTH} characters`).max(200);

// ---------- Users ----------

adminRouter.get('/users', async (req, res) => {
  const { rows } = await query(`
    SELECT u.id, u.name, u.email, u.role, u.is_active, u.created_at,
           count(pm.id)::int AS project_count
    FROM users u LEFT JOIN project_members pm ON pm.user_id = u.id
    GROUP BY u.id ORDER BY u.name`);
  res.json(rows);
});

const newUserSchema = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(200),
  password,
  role: z.enum(['admin', 'user']).default('user'),
});

adminRouter.post('/users', async (req, res) => {
  const body = newUserSchema.parse(req.body);
  const { rows } = await query(
    `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4)
     RETURNING id, name, email, role, is_active, created_at`,
    [body.name, body.email, await hashPassword(body.password), body.role],
  );
  await logActivity({ userId: req.user.id, action: 'user_created', details: { user_id: rows[0].id, email: body.email } });
  res.status(201).json(rows[0]);
});

const editUserSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  role: z.enum(['admin', 'user']).optional(),
  is_active: z.boolean().optional(),
  password: password.optional(),
});

adminRouter.patch('/users/:userId', async (req, res) => {
  const userId = parseId(req.params.userId);
  const body = editUserSchema.parse(req.body);
  // An admin can't lock themselves out by mistake.
  if (userId === req.user.id && (body.role === 'user' || body.is_active === false)) {
    throw new HttpError(400, 'You cannot remove your own admin rights or deactivate yourself');
  }
  const sets = [];
  const values = [];
  for (const key of ['name', 'role', 'is_active']) {
    if (body[key] !== undefined) {
      values.push(body[key]);
      sets.push(`${key} = $${values.length}`);
    }
  }
  if (body.password) {
    values.push(await hashPassword(body.password));
    sets.push(`password_hash = $${values.length}`);
  }
  if (!sets.length) throw new HttpError(400, 'Nothing to change');
  values.push(userId);
  const { rows } = await query(
    `UPDATE users SET ${sets.join(', ')} WHERE id = $${values.length}
     RETURNING id, name, email, role, is_active, created_at`,
    values,
  );
  if (!rows[0]) throw notFound('User not found');
  // A deactivated user is logged out everywhere at once.
  if (body.is_active === false || body.password) {
    await query(`DELETE FROM session WHERE (sess->>'userId')::bigint = $1`, [userId]);
  }
  const changed = Object.keys(body).filter((k) => k !== 'password');
  if (body.password) changed.push('password');
  await logActivity({ userId: req.user.id, action: 'user_updated', details: { user_id: userId, changed } });
  res.json(rows[0]);
});

// ---------- Project members ----------

async function requireProject(projectId) {
  const { rowCount } = await query('SELECT 1 FROM projects WHERE id = $1', [projectId]);
  if (!rowCount) throw notFound('Project not found');
}

adminRouter.get('/projects/:projectId/members', async (req, res) => {
  const projectId = parseId(req.params.projectId);
  await requireProject(projectId);
  const { rows } = await query(
    `SELECT u.id, u.name, u.email, u.role, u.is_active, pm.created_at AS added_at
     FROM project_members pm JOIN users u ON u.id = pm.user_id
     WHERE pm.project_id = $1 ORDER BY u.name`,
    [projectId],
  );
  res.json(rows);
});

adminRouter.post('/projects/:projectId/members', async (req, res) => {
  const projectId = parseId(req.params.projectId);
  const { user_id: userId } = z.object({ user_id: z.number().int().positive() }).parse(req.body);
  await requireProject(projectId);
  const { rowCount } = await query('SELECT 1 FROM users WHERE id = $1', [userId]);
  if (!rowCount) throw notFound('User not found');
  await query(
    'INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [projectId, userId],
  );
  await logActivity({ userId: req.user.id, projectId, action: 'member_added', details: { user_id: userId } });
  res.status(201).json({ ok: true });
});

adminRouter.delete('/projects/:projectId/members/:userId', async (req, res) => {
  const projectId = parseId(req.params.projectId);
  const userId = parseId(req.params.userId);
  const { rowCount } = await query(
    'DELETE FROM project_members WHERE project_id = $1 AND user_id = $2',
    [projectId, userId],
  );
  if (!rowCount) throw notFound('This person is not a member of the project');
  await logActivity({ userId: req.user.id, projectId, action: 'member_removed', details: { user_id: userId } });
  res.json({ ok: true });
});

// ---------- Activity log and AI usage ----------

adminRouter.get('/activity', async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  const { rows } = await query(
    `SELECT a.id, a.action, a.details, a.created_at, a.project_id,
            u.name AS user_name, p.name AS project_name
     FROM activity_log a
     LEFT JOIN users u ON u.id = a.user_id
     LEFT JOIN projects p ON p.id = a.project_id
     ORDER BY a.created_at DESC, a.id DESC LIMIT $1`,
    [limit],
  );
  res.json(rows);
});

adminRouter.get('/ai-usage', async (req, res) => {
  const { rows } = await query(`
    SELECT model, count(*)::int AS calls, coalesce(sum(tokens_in), 0)::bigint AS tokens_in,
           coalesce(sum(tokens_out), 0)::bigint AS tokens_out, coalesce(sum(cost), 0) AS cost
    FROM ai_usage GROUP BY model ORDER BY model`);
  const { rows: byProject } = await query(`
    SELECT p.id AS project_id, coalesce(p.name, p.code, 'Project ' || p.id) AS project_name, count(*)::int AS calls,
           coalesce(sum(u.tokens_in), 0)::bigint AS tokens_in, coalesce(sum(u.tokens_out), 0)::bigint AS tokens_out,
           coalesce(sum(u.cost), 0) AS cost, max(u.created_at) AS last_used
    FROM ai_usage u LEFT JOIN projects p ON p.id = u.project_id
    GROUP BY p.id ORDER BY last_used DESC`);
  const { rows: recent } = await query(`
    SELECT u.id, u.model, u.tokens_in, u.tokens_out, u.cost, u.created_at, j.type AS job_type,
           us.name AS user_name, coalesce(p.name, p.code) AS project_name
    FROM ai_usage u LEFT JOIN jobs j ON j.id = u.job_id LEFT JOIN users us ON us.id = u.user_id
    LEFT JOIN projects p ON p.id = u.project_id
    ORDER BY u.created_at DESC LIMIT 100`);
  res.json({ by_model: rows, by_project: byProject, recent });
});
