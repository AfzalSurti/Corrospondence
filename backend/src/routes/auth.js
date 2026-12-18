// POST /api/login, POST /api/logout, GET /api/me, POST /api/me/password
import { Router } from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { query } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { checkPassword, dummyCheck, hashPassword, MIN_PASSWORD_LENGTH } from '../lib/passwords.js';
import { logActivity } from '../lib/activity.js';
import { requireLogin } from '../middleware/auth.js';

export const authRouter = Router();

// At most 10 failed logins per 15 minutes for one email from one network address,
// to stop password guessing. Successful logins don't count, so a whole office
// sharing one internet address can still log in normally.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${String(req.body?.email ?? '').trim().toLowerCase()}`,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many failed logins. Try again in 15 minutes.' },
});

const loginSchema = z.object({
  email: z.string().trim().email().max(200),
  password: z.string().min(1).max(200),
});

authRouter.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const { rows } = await query(
    'SELECT id, password_hash, is_active FROM users WHERE lower(email) = lower($1)',
    [email],
  );
  const user = rows[0];
  const ok = user ? await checkPassword(user.password_hash, password) : await dummyCheck(password);
  // Same message for a wrong email, a wrong password and a deactivated account.
  if (!ok || !user.is_active) throw new HttpError(401, 'Wrong email or password');

  // A fresh session id at every login stops "session fixation" attacks.
  await new Promise((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
  req.session.userId = user.id;
  await logActivity({ userId: user.id, action: 'login' });
  res.json(await currentUser(user.id));
});

authRouter.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('ae.sid');
    res.json({ ok: true });
  });
});

authRouter.get('/me', requireLogin, async (req, res) => {
  res.json(await currentUser(req.user.id));
});

const passwordSchema = z.object({
  current_password: z.string().min(1).max(200),
  new_password: z.string().min(MIN_PASSWORD_LENGTH, `At least ${MIN_PASSWORD_LENGTH} characters`).max(200),
});

authRouter.post('/me/password', requireLogin, async (req, res) => {
  const body = passwordSchema.parse(req.body);
  const { rows } = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!(await checkPassword(rows[0].password_hash, body.current_password))) {
    throw new HttpError(400, 'Current password is wrong');
  }
  await query('UPDATE users SET password_hash = $1 WHERE id = $2', [await hashPassword(body.new_password), req.user.id]);
  await logActivity({ userId: req.user.id, action: 'password_changed' });
  res.json({ ok: true });
});

async function currentUser(id) {
  const { rows } = await query('SELECT id, name, email, role FROM users WHERE id = $1', [id]);
  return rows[0];
}
