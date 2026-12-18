// Writes one line to the activity log (who did what, in which project).
import { query } from '../db.js';

export async function logActivity({ userId, projectId = null, action, details = {} }, db = { query }) {
  await db.query(
    'INSERT INTO activity_log (user_id, project_id, action, details) VALUES ($1, $2, $3, $4)',
    [userId ?? null, projectId, action, details],
  );
}
