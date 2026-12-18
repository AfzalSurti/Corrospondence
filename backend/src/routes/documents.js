// Agreement files: upload in parts, view, delete; and job status.
//
// Large PDFs (your agreements are up to 177 MB) are sent in 8 MB parts:
//   1. POST   /uploads                     -> starts an upload, returns its id
//   2. PUT    /uploads/:uploadId?offset=N  -> sends one part (repeat)
//   3. POST   /uploads/:uploadId/complete  -> checks the file, stores it, queues a reading job
// If the connection drops, the browser asks where to continue from and resends from there.
import { Router } from 'express';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import { config } from '../config.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';
import { logActivity } from '../lib/activity.js';
import { parseId } from '../middleware/auth.js';

export const documentsRouter = Router({ mergeParams: true });

const tmpDir = () => path.join(config.storageDir, 'tmp');
const partPath = (uploadId) => path.join(tmpDir(), `${uploadId}.part`);

function parseUuid(value) {
  if (!/^[0-9a-f-]{36}$/.test(String(value))) throw notFound('Upload not found');
  return value;
}

// Keep only a plain file name: no folders, no control characters.
function cleanFileName(name) {
  const base = path.basename(String(name).replace(/\\/g, '/'));
  return base.replace(/[\u0000-\u001f]/g, '').slice(0, 255) || 'agreement.pdf';
}

async function getUpload(projectId, uploadId) {
  const { rows } = await query('SELECT * FROM uploads WHERE id = $1 AND project_id = $2', [uploadId, projectId]);
  if (!rows[0]) throw notFound('Upload not found');
  return rows[0];
}

// ---------- 1. Start ----------

const startSchema = z.object({
  agreement_type: z.enum(['client_ae', 'client_contractor']),
  volume_no: z.number().int().min(1).max(99).nullable().optional(),
  file_name: z.string().min(1).max(1000),
  size_bytes: z.number().int().positive(),
});

documentsRouter.post('/uploads', async (req, res) => {
  const body = startSchema.parse(req.body);
  if (!/\.pdf$/i.test(body.file_name)) throw badRequest('Only PDF files can be uploaded');
  if (body.size_bytes > config.maxUploadBytes) {
    throw badRequest(`File is larger than ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB`);
  }
  const id = crypto.randomUUID();
  await fsp.mkdir(tmpDir(), { recursive: true });
  await fsp.writeFile(partPath(id), '');
  await query(
    `INSERT INTO uploads (id, project_id, agreement_type, volume_no, file_name, size_bytes, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, req.projectId, body.agreement_type, body.volume_no ?? null, cleanFileName(body.file_name),
      body.size_bytes, req.user.id],
  );
  res.status(201).json({ upload_id: id, chunk_bytes: config.chunkBytes, received_bytes: 0 });
});

// Where to continue from after a dropped connection.
documentsRouter.get('/uploads/:uploadId', async (req, res) => {
  const upload = await getUpload(req.projectId, parseUuid(req.params.uploadId));
  res.json({ upload_id: upload.id, size_bytes: upload.size_bytes, received_bytes: upload.received_bytes });
});

// ---------- 2. One part ----------

documentsRouter.put(
  '/uploads/:uploadId',
  express.raw({ type: 'application/octet-stream', limit: config.chunkBytes + 1024 }),
  async (req, res) => {
    const uploadId = parseUuid(req.params.uploadId);
    const offset = Number(req.query.offset);
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw badRequest('Empty part');
    if (req.body.length > config.chunkBytes) throw badRequest('Part is too large');

    const received = await transaction(async (client) => {
      // Lock the row so two parts of the same upload can't be written at once.
      const { rows } = await client.query(
        'SELECT * FROM uploads WHERE id = $1 AND project_id = $2 FOR UPDATE',
        [uploadId, req.projectId],
      );
      const upload = rows[0];
      if (!upload) throw notFound('Upload not found');
      if (offset !== upload.received_bytes) {
        throw new HttpError(409, `Expected part starting at ${upload.received_bytes}`);
      }
      const newTotal = upload.received_bytes + req.body.length;
      if (newTotal > upload.size_bytes) throw badRequest('More data than the file size given');
      // Write at the exact position, so a retried part can never be added twice.
      const handle = await fsp.open(partPath(uploadId), 'r+');
      try {
        await handle.write(req.body, 0, req.body.length, offset);
      } finally {
        await handle.close();
      }
      await client.query('UPDATE uploads SET received_bytes = $1 WHERE id = $2', [newTotal, uploadId]);
      return newTotal;
    });
    res.json({ received_bytes: received });
  },
);

// ---------- 3. Complete ----------

function sha256OfFile(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(filePath).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

async function startsWithPdfHeader(filePath) {
  const handle = await fsp.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(1024);
    const { bytesRead } = await handle.read(buf, 0, 1024, 0);
    // A real PDF has "%PDF-" within its first 1024 bytes.
    return buf.subarray(0, bytesRead).includes('%PDF-');
  } finally {
    await handle.close();
  }
}

documentsRouter.post('/uploads/:uploadId/complete', async (req, res) => {
  const uploadId = parseUuid(req.params.uploadId);
  const upload = await getUpload(req.projectId, uploadId);
  if (upload.received_bytes !== upload.size_bytes) {
    throw badRequest(`File is incomplete: ${upload.received_bytes} of ${upload.size_bytes} bytes received`);
  }
  const tmpFile = partPath(uploadId);
  if (!(await startsWithPdfHeader(tmpFile))) {
    await discardUpload(uploadId);
    throw badRequest('This file is not a PDF');
  }
  const sha256 = await sha256OfFile(tmpFile);

  // Files are kept as storage/files/<project id>/<random id>.pdf, never under the user's file name.
  const relPath = path.posix.join('files', String(req.projectId), `${crypto.randomUUID()}.pdf`);
  const finalPath = path.join(config.storageDir, relPath);

  const result = await transaction(async (client) => {
    const { rows: agreementRows } = await client.query(
      `INSERT INTO agreements (project_id, type) VALUES ($1, $2)
       ON CONFLICT (project_id, type) DO UPDATE SET type = EXCLUDED.type RETURNING id`,
      [req.projectId, upload.agreement_type],
    );
    const agreementId = agreementRows[0].id;
    const { rows: same } = await client.query(
      'SELECT id, file_name FROM documents WHERE agreement_id = $1 AND sha256 = $2',
      [agreementId, sha256],
    );
    if (same[0]) throw new HttpError(409, `This exact file is already uploaded as "${same[0].file_name}"`);

    await fsp.mkdir(path.dirname(finalPath), { recursive: true });
    await fsp.rename(tmpFile, finalPath);
    const { rows: docRows } = await client.query(
      `INSERT INTO documents (agreement_id, volume_no, file_name, storage_path, size_bytes, sha256, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, file_name, volume_no, size_bytes, status, created_at`,
      [agreementId, upload.volume_no, upload.file_name, relPath, upload.size_bytes, sha256, req.user.id],
    );
    const document = docRows[0];
    // Hand the reading work to the Python worker through the job queue.
    const { rows: jobRows } = await client.query(
      `INSERT INTO jobs (type, project_id, payload) VALUES ('read_document', $1, $2) RETURNING id, status`,
      [req.projectId, { document_id: document.id }],
    );
    await client.query('DELETE FROM uploads WHERE id = $1', [uploadId]);
    await logActivity(
      { userId: req.user.id, projectId: req.projectId, action: 'document_uploaded',
        details: { document_id: document.id, file_name: document.file_name, agreement_type: upload.agreement_type } },
      client,
    );
    return { document, job: jobRows[0] };
  }).catch(async (error) => {
    // Leave nothing half-done on disk. The user starts the upload again.
    await fsp.rm(finalPath, { force: true });
    await discardUpload(uploadId);
    throw error;
  });

  res.status(201).json(result);
});

async function discardUpload(uploadId) {
  await query('DELETE FROM uploads WHERE id = $1', [uploadId]);
  await fsp.rm(partPath(uploadId), { force: true });
}

documentsRouter.delete('/uploads/:uploadId', async (req, res) => {
  const uploadId = parseUuid(req.params.uploadId);
  await getUpload(req.projectId, uploadId);
  await discardUpload(uploadId);
  res.json({ ok: true });
});

// ---------- Stored documents ----------

async function getDocument(projectId, documentId) {
  const { rows } = await query(
    `SELECT d.*, a.type AS agreement_type FROM documents d JOIN agreements a ON a.id = d.agreement_id
     WHERE d.id = $1 AND a.project_id = $2`,
    [documentId, projectId],
  );
  if (!rows[0]) throw notFound('Document not found');
  return rows[0];
}

// Opens the PDF in the browser. Only reachable after the project permission check.
documentsRouter.get('/documents/:documentId/file', async (req, res) => {
  const doc = await getDocument(req.projectId, parseId(req.params.documentId));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(doc.file_name)}`);
  res.sendFile(path.join(config.storageDir, doc.storage_path));
});

documentsRouter.delete('/documents/:documentId', async (req, res) => {
  const doc = await getDocument(req.projectId, parseId(req.params.documentId));
  await transaction(async (client) => {
    await client.query('DELETE FROM documents WHERE id = $1', [doc.id]);
    // Cancel any reading job for this document that hasn't started.
    await client.query(
      `DELETE FROM jobs WHERE status = 'waiting' AND type = 'read_document' AND (payload->>'document_id')::bigint = $1`,
      [doc.id],
    );
    await logActivity(
      { userId: req.user.id, projectId: req.projectId, action: 'document_deleted',
        details: { document_id: doc.id, file_name: doc.file_name } },
      client,
    );
  });
  await fsp.rm(path.join(config.storageDir, doc.storage_path), { force: true });
  res.json({ ok: true });
});

// ---------- Jobs ----------

documentsRouter.get('/jobs', async (req, res) => {
  const { rows } = await query(
    `SELECT id, type, payload, status, progress, message, error, created_at, updated_at
     FROM jobs WHERE project_id = $1 ORDER BY id DESC LIMIT 50`,
    [req.projectId],
  );
  res.json(rows);
});

documentsRouter.get('/jobs/:jobId', async (req, res) => {
  const { rows } = await query(
    `SELECT id, type, payload, status, progress, message, error, created_at, updated_at
     FROM jobs WHERE id = $1 AND project_id = $2`,
    [parseId(req.params.jobId), req.projectId],
  );
  if (!rows[0]) throw notFound('Job not found');
  res.json(rows[0]);
});
