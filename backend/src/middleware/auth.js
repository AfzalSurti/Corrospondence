// Login and permission checks (docs/BACKBONE.md section 3).
import { query } from '../db.js';
import { HttpError, notFound, forbidden } from '../lib/errors.js';

// Loads the logged-in user from the database on every request, so a user the
// admin deactivates loses access at once, not when their cookie expires.
export async function requireLogin(req, res, next) {
  const userId = req.session?.userId;
  if (!userId) throw new HttpError(401, 'Please log in');
  const { rows } = await query('SELECT id, name, email, role, is_active FROM users WHERE id = $1', [userId]);
  const user = rows[0];
  if (!user || !user.is_active) {
    req.session.destroy(() => {});
    throw new HttpError(401, 'Please log in');
  }
  req.user = user;
  next();
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') throw forbidden('Admins only');
  next();
}

export function parseId(value) {
  if (!/^\d{1,15}$/.test(String(value))) throw notFound();
  return Number(value);
}

// Can this user open this project? Admin: always. User: only if a member.
export async function canAccessProject(user, projectId) {
  if (user.role === 'admin') {
    const { rowCount } = await query('SELECT 1 FROM projects WHERE id = $1', [projectId]);
    return rowCount > 0;
  }
  const { rowCount } = await query(
    'SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2',
    [projectId, user.id],
  );
  return rowCount > 0;
}

// Runs before every /projects/:projectId/... request. Answers "not found" (not
// "forbidden") so people can't tell which project numbers exist.
export async function loadProject(req, res, next) {
  const projectId = parseId(req.params.projectId);
  if (!(await canAccessProject(req.user, projectId))) throw notFound('Project not found');
  req.projectId = projectId;
  next();
}

// Blocks requests sent by other websites. Our React app adds this header to
// every change request; a browser won't let another site add it.
export function requireAppHeader(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-Requested-With') !== 'ae-app') throw forbidden('Request not accepted');
  next();
}
