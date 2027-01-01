// Projects: list, create, view, edit, delete (admin). Every field is optional.
import { Router } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import { config } from '../config.js';
import { forbidden } from '../lib/errors.js';
import { logActivity } from '../lib/activity.js';
import { loadProject } from '../middleware/auth.js';
import { deleteUnusedAccounts } from './mail.js';
import { TODAY_SQL } from './deadlines.js';

export const projectsRouter = Router();

// ---------- Input rules ----------

// Empty boxes on the form arrive as '' and are stored as "no value".
const emptyToNull = (v) => (typeof v === 'string' && v.trim() === '' ? null : v);
const text = (max = 2000) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable().optional());
// Decimal numbers stay as text (never floating point). "3,43,20,28,332.00" is accepted.
const decimal = z.preprocess(
  (v) => {
    v = emptyToNull(v);
    return typeof v === 'number' ? String(v) : typeof v === 'string' ? v.replace(/[,\s]/g, '') : v;
  },
  z.string().regex(/^\d{1,14}(\.\d{1,3})?$/, 'Must be a number').nullable().optional(),
);
const wholeNumber = z.preprocess(
  (v) => {
    v = emptyToNull(v);
    return typeof v === 'string' ? Number(v) : v;
  },
  z.number().int('Must be a whole number').min(0).max(10000).nullable().optional(),
);
const date = z.preprocess(emptyToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date').nullable().optional());

const PROJECT_FIELDS = {
  code: text(100),
  name: text(500),
  name_of_work: text(4000),
  nh_no: text(100),
  chainage_from: text(50),
  chainage_to: text(50),
  length_km: decimal,
  state: text(100),
  contract_type: text(100),
  contract_price: decimal,
  construction_months: wholeNumber,
  defect_liability_months: wholeNumber,
  retention_percent: decimal,
  letter_no_format: text(200),
};

const partySchema = z.object({
  name: text(500),
  addresses: text(4000),
  email: text(500),
  contact_person: text(200),
  designation: text(200),
});

const dateSchema = z.object({
  agreement_type: z.enum(['client_ae', 'client_contractor']),
  kind: z.enum(['loa', 'agreement', 'commencement']),
  date,
  reference_no: text(500),
});

const projectSchema = z.object({
  ...PROJECT_FIELDS,
  parties: z
    .object({ authority: partySchema.optional(), contractor: partySchema.optional(), ae_firm: partySchema.optional() })
    .optional(),
  dates: z.array(dateSchema).max(6).optional(),
});

// ---------- Saving ----------

async function saveProjectDetails(client, projectId, body) {
  const keys = Object.keys(PROJECT_FIELDS).filter((k) => body[k] !== undefined);
  if (keys.length) {
    const sets = keys.map((k, i) => `${k} = $${i + 1}`);
    await client.query(
      `UPDATE projects SET ${sets.join(', ')}, updated_at = now() WHERE id = $${keys.length + 1}`,
      [...keys.map((k) => body[k]), projectId],
    );
  }
  for (const [type, party] of Object.entries(body.parties ?? {})) {
    if (!party) continue;
    await client.query(
      `INSERT INTO parties (project_id, type, name, addresses, email, contact_person, designation)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (project_id, type) DO UPDATE SET name = $3, addresses = $4, email = $5,
         contact_person = $6, designation = $7`,
      [projectId, type, party.name ?? null, party.addresses ?? null, party.email ?? null,
        party.contact_person ?? null, party.designation ?? null],
    );
  }
  for (const d of body.dates ?? []) {
    await client.query(
      `INSERT INTO project_dates (project_id, agreement_type, kind, date, reference_no)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (project_id, agreement_type, kind) DO UPDATE SET date = $4, reference_no = $5`,
      [projectId, d.agreement_type, d.kind, d.date ?? null, d.reference_no ?? null],
    );
  }
}

// ---------- Requests ----------

// Admin sees every project; a user sees only projects they are a member of.
projectsRouter.get('/', async (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const { rows } = await query(
    `SELECT p.id, p.code, p.name, p.name_of_work, p.state, p.created_at, p.updated_at,
            (SELECT count(*)::int FROM documents d JOIN agreements a ON a.id = d.agreement_id
              WHERE a.project_id = p.id) AS document_count,
            (SELECT name FROM parties WHERE project_id = p.id AND type = 'contractor') AS contractor_name
     FROM projects p
     WHERE $1 OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = $2)
     ORDER BY p.updated_at DESC`,
    [isAdmin, req.user.id],
  );
  res.json(rows);
});

projectsRouter.post('/', async (req, res) => {
  const body = projectSchema.parse(req.body);
  const projectId = await transaction(async (client) => {
    const { rows } = await client.query('INSERT INTO projects (created_by) VALUES ($1) RETURNING id', [req.user.id]);
    const id = rows[0].id;
    // Whoever creates a project is a member of it.
    await client.query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)', [id, req.user.id]);
    await saveProjectDetails(client, id, body);
    await logActivity({ userId: req.user.id, projectId: id, action: 'project_created' }, client);
    return id;
  });
  res.status(201).json(await getProject(projectId, req.user));
});

projectsRouter.get('/:projectId', loadProject, async (req, res) => {
  res.json(await getProject(req.projectId, req.user));
});

projectsRouter.patch('/:projectId', loadProject, async (req, res) => {
  const body = projectSchema.parse(req.body);
  await transaction(async (client) => {
    await saveProjectDetails(client, req.projectId, body);
    await logActivity(
      { userId: req.user.id, projectId: req.projectId, action: 'project_updated', details: { fields: Object.keys(body) } },
      client,
    );
  });
  res.json(await getProject(req.projectId, req.user));
});

// Deleting removes the project, its records and its stored files. Admin only.
projectsRouter.delete('/:projectId', loadProject, async (req, res) => {
  if (req.user.role !== 'admin') throw forbidden('Only an admin can delete a project');
  const { rows } = await transaction(async (client) => {
    const deleted = await client.query('DELETE FROM projects WHERE id = $1 RETURNING name, code', [req.projectId]);
    await deleteUnusedAccounts(client);
    return deleted;
  });
  await logActivity({ userId: req.user.id, action: 'project_deleted', details: { project_id: req.projectId, ...rows[0] } });
  // Agreements and letter attachments are all kept under storage/files/<project id>/.
  await fs.rm(path.join(config.storageDir, 'files', String(req.projectId)), { recursive: true, force: true });
  res.json({ ok: true });
});

export async function getProject(projectId, user) {
  const [project, parties, dates, agreements, members, counts] = await Promise.all([
    query('SELECT * FROM projects WHERE id = $1', [projectId]),
    query('SELECT type, name, addresses, email, contact_person, designation FROM parties WHERE project_id = $1', [projectId]),
    query(
      `SELECT agreement_type, kind, date, reference_no FROM project_dates WHERE project_id = $1
       ORDER BY agreement_type, kind`,
      [projectId],
    ),
    query(
      `SELECT a.type, a.title,
              coalesce(json_agg(json_build_object(
                'id', d.id, 'file_name', d.file_name, 'title', d.title, 'description', d.description, 'volume_no', d.volume_no, 'size_bytes', d.size_bytes,
                'page_count', d.page_count, 'status', d.status, 'created_at', d.created_at, 'error', d.error,
                'pages_read', (SELECT count(*) FROM pages pg WHERE pg.document_id = d.id),
                'ocr_pages', (SELECT count(*) FROM pages pg WHERE pg.document_id = d.id AND pg.method = 'ocr'),
                'clause_count', (SELECT count(*) FROM clauses c WHERE c.document_id = d.id))
                ORDER BY d.volume_no NULLS LAST, d.id) FILTER (WHERE d.id IS NOT NULL), '[]') AS documents
       FROM agreements a LEFT JOIN documents d ON d.agreement_id = a.id
       WHERE a.project_id = $1 GROUP BY a.id ORDER BY a.type`,
      [projectId],
    ),
    query(
      `SELECT u.id, u.name FROM project_members m JOIN users u ON u.id = m.user_id
       WHERE m.project_id = $1 ORDER BY u.name`,
      [projectId],
    ),
    query(
      `SELECT
         (SELECT count(*)::int FROM clause_changes cc JOIN agreements a ON a.id = cc.agreement_id
           WHERE a.project_id = $1 AND cc.status = 'suggested') AS pending_changes,
         (SELECT count(*)::int FROM clauses c JOIN agreements a ON a.id = c.agreement_id WHERE a.project_id = $1) AS clauses,
         (SELECT count(*)::int FROM incoming WHERE project_id = $1) AS incoming,
         (SELECT count(*)::int FROM letters WHERE project_id = $1 AND status <> 'issued') AS open_letters,
         (SELECT count(*)::int FROM letters WHERE project_id = $1 AND status = 'issued') AS issued_letters,
         -- Deadlines that need somebody now: late, due within 7 days, or a suggestion to confirm.
         (SELECT count(*)::int FROM deadlines WHERE project_id = $1
           AND (status = 'suggested' OR (status = 'open' AND due_date <= ${TODAY_SQL} + 7))) AS deadlines`,
      [projectId],
    ),
  ]);
  const partyMap = { authority: null, contractor: null, ae_firm: null };
  for (const p of parties.rows) partyMap[p.type] = p;
  return {
    ...project.rows[0],
    parties: partyMap,
    dates: dates.rows,
    agreements: agreements.rows,
    members: members.rows,
    counts: counts.rows[0],
    can_delete: user.role === 'admin',
  };
}
