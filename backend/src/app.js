// Builds the Express application: security settings, login sessions, routes, errors.
import express from 'express';
import helmet from 'helmet';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import { ZodError } from 'zod';
import { pool } from './db.js';
import { config } from './config.js';
import { authRouter } from './routes/auth.js';
import { adminRouter } from './routes/admin.js';
import { projectsRouter } from './routes/projects.js';
import { documentsRouter } from './routes/documents.js';
import { clausesRouter } from './routes/clauses.js';
import { lettersRouter } from './routes/letters.js';
import { allDeadlinesRouter, deadlinesRouter } from './routes/deadlines.js';
import { mailAccountsRouter, mailRouter } from './routes/mail.js';
import { questionsRouter } from './routes/questions.js';
import { loadProject, requireAppHeader, requireLogin } from './middleware/auth.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.isProduction) app.set('trust proxy', 1); // behind Nginx on the VPS

  app.use(helmet());
  app.use(express.json({ limit: '1mb' }));

  // Login sessions are stored in PostgreSQL, so restarting the API logs nobody out.
  const PgStore = connectPgSimple(session);
  app.use(
    session({
      name: 'ae.sid',
      store: new PgStore({ pool, tableName: 'session', createTableIfMissing: false }),
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      rolling: true, // each request extends the session
      cookie: {
        httpOnly: true, // page scripts can't read the cookie
        sameSite: 'strict', // the cookie is not sent with requests from other websites
        secure: config.isProduction, // HTTPS only on the VPS
        maxAge: config.sessionHours * 60 * 60 * 1000,
      },
    }),
  );

  const api = express.Router();
  api.use(requireAppHeader);
  api.get('/health', (req, res) => res.json({ ok: true }));
  api.use('/', authRouter);
  api.use('/admin', adminRouter);
  api.use('/deadlines', requireLogin, allDeadlinesRouter);
  api.use('/mail-accounts', requireLogin, mailAccountsRouter);
  api.use('/projects', requireLogin, projectsRouter);
  // Everything inside a project passes the permission check once.
  const inProject = express.Router({ mergeParams: true });
  inProject.use(documentsRouter, clausesRouter, lettersRouter, deadlinesRouter, questionsRouter, mailRouter);
  api.use('/projects/:projectId', requireLogin, loadProject, inProject);
  app.use('/api', api);

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(errorHandler);
  return app;
}

// Turns every error into a short JSON answer. Details of unexpected errors go to
// the server log only, never to the browser.
function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error instanceof ZodError) {
    return res.status(400).json({
      error: 'Please check the form',
      fields: error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    });
  }
  if (error.status && error.status < 500) {
    return res.status(error.status).json({ error: error.expose === false ? 'Bad request' : error.message });
  }
  if (error.code === '23505') return res.status(409).json({ error: 'This already exists' }); // unique rule
  console.error(error);
  res.status(500).json({ error: 'Something went wrong on the server' });
}
